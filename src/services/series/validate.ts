import { ERROR_CODES } from '@constants';
import type { SeriesAttempt, SeriesCompletion, SeriesResult } from '@model/series';
import { resultExitCode, successfulTermination } from '@services/command/status';
import { RunChartError } from '@services/errors';
import {
  integer,
  invalid,
  nullableNumber,
  number,
  quality,
  record,
  text,
} from '@services/validation/result-values';
import { validateTermination } from '@services/validation/termination';

import { SERIES_MIN_COVERAGE, seriesStatistics } from './statistics';

/**
 * Predictable references stay inside the new series directory and are never executed.
 * @param {SeriesAttempt['phase']} phase Warmup or measured-run phase.
 * @param {number} index One-based attempt number within its phase.
 * @returns {string} Relative artifact filename for the attempt.
 */
export const seriesAttemptFile = (phase: SeriesAttempt['phase'], index: number): string =>
  `${phase === 'warmup' ? 'warmup' : 'run'}-${String(index).padStart(4, '0')}.json`;

const verifyAttemptMeasurements = (result: SeriesAttempt, path: string): void => {
  if (result.file !== null && result.file !== seriesAttemptFile(result.phase, result.index))
    invalid(`${path}.file`, 'must match its phase and index filename');
  if (
    (result.observedCpuMs === null) !== (result.cpuQuality === 'unavailable') ||
    (result.observedCpuMs === null) !== (result.cpuCoverageRatio === 0)
  )
    invalid(path, 'has inconsistent CPU availability, quality or coverage');
  if (
    result.durationMs === 0 &&
    (result.cpuCoverageRatio > 0 || (result.rssCoverageRatio ?? 0) > 0)
  )
    invalid(path, 'cannot have interval coverage without duration');
  if (
    (result.maxObservedRssBytes === null) !== (result.rssQuality === 'unavailable') ||
    (result.maxObservedRssBytes === null && (result.rssCoverageRatio ?? 0) > 0)
  )
    invalid(path, 'has inconsistent RSS availability, quality or coverage');
};

const attempt = (value: unknown, position: number): SeriesAttempt => {
  const path = `attempts[${position}]`;
  const input = record(value, path);
  const phase =
    input.phase === 'warmup' || input.phase === 'measured'
      ? input.phase
      : invalid(`${path}.phase`, 'must be warmup or measured');
  const index = integer(input.index, `${path}.index`, 1, 1000);
  const durationMs = number(input.durationMs, `${path}.durationMs`);
  const observedCpuMs =
    input.observedCpuMs === null
      ? null
      : number(
          input.observedCpuMs,
          `${path}.observedCpuMs`,
          (Number.MAX_SAFE_INTEGER / 100) * durationMs,
        );
  const result: SeriesAttempt = {
    phase,
    index,
    file: input.file === null ? null : text(input.file, `${path}.file`, 32),
    durationMs,
    observedCpuMs,
    maxObservedRssBytes: nullableNumber(
      input.maxObservedRssBytes,
      `${path}.maxObservedRssBytes`,
      true,
    ),
    cpuQuality: quality(input.cpuQuality, `${path}.cpuQuality`),
    rssQuality: quality(input.rssQuality, `${path}.rssQuality`),
    cpuCoverageRatio: number(input.cpuCoverageRatio, `${path}.cpuCoverageRatio`, 1),
    rssCoverageRatio:
      input.rssCoverageRatio === null
        ? null
        : number(input.rssCoverageRatio, `${path}.rssCoverageRatio`, 1),
    termination: validateTermination(input.termination),
  };
  verifyAttemptMeasurements(result, path);
  return result;
};

const completion = (value: unknown): SeriesCompletion => {
  const input = record(value, 'completion');
  const reason = input.reason;
  if (
    reason !== 'completed' &&
    reason !== 'run-failed' &&
    reason !== 'timed-out' &&
    reason !== 'interrupted' &&
    reason !== 'run-error' &&
    reason !== 'artifact-error'
  )
    invalid('completion.reason', 'has an unsupported completion reason');
  let error: SeriesCompletion['error'];
  if (input.error !== undefined) {
    const details = record(input.error, 'completion.error');
    error = {
      code: text(details.code, 'completion.error.code', 128),
      message: text(details.message, 'completion.error.message', 512),
    };
    if (!/^ERR_RUN_CHART_[A-Z_]+$/.test(error.code))
      invalid('completion.error.code', 'must be a run-chart error code');
  }
  const result: SeriesCompletion = {
    reason: reason as SeriesCompletion['reason'],
    exitCode: integer(input.exitCode, 'completion.exitCode', 0, 255),
    ...(error ? { error } : {}),
  };
  if ((result.reason === 'completed') !== (result.exitCode === 0))
    invalid('completion.exitCode', 'must be zero exactly for a completed series');
  if ((reason === 'run-error' || reason === 'artifact-error') !== (error !== undefined))
    invalid('completion.error', 'must describe execution or artifact errors only');
  return result;
};

const verifyCompletedWorkloads = (result: SeriesResult, warmup: number, measured: number): void => {
  const end = result.completion;
  const last = result.attempts.at(-1);
  if (
    end.reason === 'completed' &&
    (warmup !== result.requested.warmup ||
      measured !== result.requested.runs ||
      !last ||
      !successfulTermination(last.termination) ||
      last.file === null)
  )
    invalid('completion', 'requires every requested attempt to finish and save successfully');
  if (
    end.reason === 'run-failed' &&
    (!last ||
      successfulTermination(last.termination) ||
      last.termination.interrupted ||
      end.exitCode !== resultExitCode(last))
  )
    invalid('completion', 'must match the last failed workload status');
};

const verifyInterruption = (result: SeriesResult): void => {
  const end = result.completion;
  const last = result.attempts.at(-1);
  if (end.reason === 'timed-out' && (!last?.termination.timedOut || end.exitCode !== 124))
    invalid('completion', 'must match the last timed-out workload');
  if (end.reason !== 'interrupted') return;
  if (end.exitCode !== 130 && end.exitCode !== 143)
    invalid('completion', 'must preserve SIGINT or SIGTERM status');
  if (last?.termination.interrupted && end.exitCode !== resultExitCode(last))
    invalid('completion', 'must preserve the last requested interruption');
  if (last && !successfulTermination(last.termination) && !last.termination.interrupted)
    invalid(
      'completion',
      'must preserve a failed workload instead of replacing it with an interruption',
    );
};

const verifyFailedArtifacts = (result: SeriesResult, warmup: number, measured: number): void => {
  const end = result.completion;
  const last = result.attempts.at(-1);
  if (
    end.reason === 'artifact-error' &&
    last &&
    !successfulTermination(last.termination) &&
    end.exitCode !== resultExitCode(last)
  )
    invalid('completion', 'must preserve workload failure or interruption when saving fails');
  if (last?.file === null && end.reason !== 'artifact-error')
    invalid('completion', 'must explain an unsaved attempt');
  if (
    end.reason === 'run-error' &&
    (warmup + measured === result.requested.warmup + result.requested.runs ||
      (last && !successfulTermination(last.termination)))
  )
    invalid('completion', 'must explain failure before a pending attempt produced a result');
};

const verifySequence = (result: SeriesResult): void => {
  let warmup = 0;
  let measured = 0;
  for (const [position, current] of result.attempts.entries()) {
    if (current.phase === 'warmup') {
      if (measured || ++warmup > result.requested.warmup || current.index !== warmup)
        invalid('attempts', 'must contain ordered warmups before measured runs');
    } else if (
      warmup !== result.requested.warmup ||
      ++measured > result.requested.runs ||
      current.index !== measured
    )
      invalid('attempts', 'must contain measured runs in order after every warmup');
    if (
      position < result.attempts.length - 1 &&
      (!successfulTermination(current.termination) || current.file === null)
    )
      invalid('attempts', 'cannot continue after an unsuccessful or unsaved attempt');
  }
  verifyCompletedWorkloads(result, warmup, measured);
  verifyInterruption(result);
  verifyFailedArtifacts(result, warmup, measured);
};

/**
 * Validate bounded manifest evidence and recompute every distribution from its attempts.
 * @param {unknown} value Value to validate.
 * @returns {SeriesResult} Validated series with recomputed statistics.
 */
export const validateSeries = (value: unknown): SeriesResult => {
  const input = record(value, 'series');
  if (input.schemaVersion !== 1)
    throw new RunChartError(
      ERROR_CODES.SCHEMA_VERSION,
      'Unsupported series schemaVersion; expected 1',
    );
  if (input.kind !== 'series') invalid('kind', 'must be series');
  const requested = record(input.requested, 'requested');
  const runs = integer(requested.runs, 'requested.runs', 1, 1000);
  const warmup = integer(requested.warmup, 'requested.warmup', 0, 1000);
  if (!Array.isArray(input.attempts) || input.attempts.length > runs + warmup)
    invalid('attempts', 'must be an array bounded by requested runs and warmups');
  const attempts = Array.from(input.attempts as unknown[], attempt);
  if (input.statisticsMinCoverage !== SERIES_MIN_COVERAGE)
    invalid('statisticsMinCoverage', 'must be 0.9 for series schema version 1');
  const statistics = seriesStatistics(attempts);
  const suppliedStatistics = record(input.statistics, 'statistics');
  for (const metric of ['durationMs', 'observedCpuMs', 'maxObservedRssBytes'] as const) {
    const supplied = record(suppliedStatistics[metric], `statistics.${metric}`);
    for (const [key, expected] of Object.entries(statistics[metric]))
      if (supplied[key] !== expected)
        invalid(`statistics.${metric}.${key}`, 'must match the eligible measured attempts');
  }
  const startedAt = text(input.startedAt, 'startedAt', 64);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(startedAt) ||
    !Number.isFinite(Date.parse(startedAt)) ||
    new Date(startedAt).toISOString() !== startedAt
  )
    invalid('startedAt', 'must be a valid UTC ISO timestamp');
  const result: SeriesResult = {
    schemaVersion: 1,
    kind: 'series',
    toolVersion: text(input.toolVersion, 'toolVersion', 128),
    commandLabel: text(input.commandLabel, 'commandLabel', 4096),
    startedAt,
    requested: { runs, warmup },
    attempts,
    completion: completion(input.completion),
    statisticsMinCoverage: SERIES_MIN_COVERAGE,
    statistics,
  };
  verifySequence(result);
  return result;
};

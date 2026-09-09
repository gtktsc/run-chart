import { ERROR_CODES, MAX_DIAGNOSTICS, MAX_TRACKED_PROCESSES } from '@constants';
import type { Diagnostic, RunResult, RunSummary } from '@model';
import { RunChartError } from '@services/errors';

import { validateHistory, validateSample } from './result-history';
import { summaryMetrics, verifySummaryMetrics } from './result-metrics';
import { summaryPeaks, verifyResultPeaks } from './result-processes';
import {
  integer,
  invalid,
  near,
  nullableNumber,
  number,
  quality,
  record,
  text,
  verifyBounds,
} from './result-values';
import { validateTermination } from './termination';

const diagnostic = (value: unknown, index: number): Diagnostic => {
  const path = `measurement.diagnostics[${index}]`;
  const input = record(value, path);
  return {
    code: text(input.code, `${path}.code`, 128),
    message: text(input.message, `${path}.message`, 4096),
    count: integer(input.count, `${path}.count`, 1),
  };
};

const summary = (value: unknown, duration: number, collected: number): RunSummary => {
  const input = record(value, 'summary');
  const result: RunSummary = {
    averageCpuPercent: nullableNumber(input.averageCpuPercent, 'summary.averageCpuPercent'),
    maxCpuPercent: nullableNumber(input.maxCpuPercent, 'summary.maxCpuPercent'),
    maxObservedRssBytes: nullableNumber(
      input.maxObservedRssBytes,
      'summary.maxObservedRssBytes',
      true,
    ),
    maxObservedProcessCount: integer(
      input.maxObservedProcessCount,
      'summary.maxObservedProcessCount',
      0,
      MAX_TRACKED_PROCESSES,
    ),
    cpuCoveredMs: number(input.cpuCoveredMs, 'summary.cpuCoveredMs', duration),
    cpuCoverageRatio: number(input.cpuCoverageRatio, 'summary.cpuCoverageRatio', 1),
    cpuPartialIntervals: integer(
      input.cpuPartialIntervals,
      'summary.cpuPartialIntervals',
      0,
      collected,
    ),
    rssPartialSamples: integer(input.rssPartialSamples, 'summary.rssPartialSamples', 0, collected),
    ...summaryMetrics(input, duration, collected),
    ...(input.peaks === undefined ? {} : { peaks: summaryPeaks(input.peaks, duration) }),
  };
  if (!near(result.cpuCoverageRatio, duration === 0 ? 0 : result.cpuCoveredMs / duration))
    invalid('summary.cpuCoverageRatio', 'must match covered time divided by run duration');
  if (
    (result.averageCpuPercent === null) !== (result.maxCpuPercent === null) ||
    (result.averageCpuPercent === null) !== (result.cpuCoveredMs === 0)
  )
    invalid('summary', 'has inconsistent CPU availability and coverage');
  if (
    result.averageCpuPercent !== null &&
    result.maxCpuPercent !== null &&
    result.averageCpuPercent > result.maxCpuPercent &&
    !near(result.averageCpuPercent, result.maxCpuPercent)
  )
    invalid('summary.averageCpuPercent', 'cannot exceed the maximum');
  return result;
};

const retainedSummary = (result: Omit<RunResult, 'termination'>) => {
  let covered = 0;
  let weightedAverage = 0;
  let maximumCpu: number | null = null;
  let maximumRss: number | null = null;
  let maximumProcesses = 0;
  let cpuPartial = 0;
  let rssPartial = 0;
  for (const current of result.samples) {
    if (current.observedCpuPercent !== null && current.intervalMs !== null) {
      covered += current.intervalMs;
      weightedAverage +=
        (current.observedCpuPercent - weightedAverage) * (current.intervalMs / covered);
      maximumCpu = Math.max(maximumCpu ?? 0, current.observedCpuPercent);
    }
    if (current.observedRssBytes !== null)
      maximumRss = Math.max(maximumRss ?? 0, current.observedRssBytes);
    maximumProcesses = Math.max(maximumProcesses, current.observedProcessCount);
    cpuPartial += Number(current.cpuQuality === 'partial');
    rssPartial += Number(current.rssQuality === 'partial');
  }
  return {
    averageCpuPercent: covered === 0 ? null : weightedAverage,
    maxCpuPercent: maximumCpu,
    maxObservedRssBytes: maximumRss,
    maxObservedProcessCount: maximumProcesses,
    cpuCoveredMs: covered,
    cpuPartialIntervals: cpuPartial,
    rssPartialSamples: rssPartial,
  };
};

const verifyRetainedSummary = (
  result: Omit<RunResult, 'termination'>,
  expected: ReturnType<typeof retainedSummary>,
): void => {
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    const retained = expected[key];
    const whole = result.summary[key];
    const equivalent =
      retained === null || whole === null
        ? retained === whole
        : key === 'averageCpuPercent' || key === 'cpuCoveredMs'
          ? near(retained, whole)
          : retained === whole;
    if (result.history.dropped === 0) {
      if (!equivalent) invalid(`summary.${key}`, 'must match the complete retained history');
    } else if (
      key !== 'averageCpuPercent' &&
      retained !== null &&
      (whole === null || (whole < retained && !equivalent))
    )
      invalid(`summary.${key}`, 'cannot be smaller than the retained history');
  }
};

const verifySummary = (result: Omit<RunResult, 'termination'>): void => {
  const wholeSummary = result.summary;
  const lastObservation = result.history.toElapsedMs ?? 0;
  if (
    wholeSummary.cpuCoveredMs > lastObservation &&
    !near(wholeSummary.cpuCoveredMs, lastObservation)
  )
    invalid('summary.cpuCoveredMs', 'cannot include time after the last observation');
  const expected = retainedSummary(result);
  const covered = expected.cpuCoveredMs;
  const weightedAverage = expected.averageCpuPercent ?? 0;
  verifyRetainedSummary(result, expected);
  if (
    result.history.dropped > 0 &&
    wholeSummary.averageCpuPercent !== null &&
    wholeSummary.maxCpuPercent !== null
  ) {
    const retainedIntegral = (weightedAverage / 100) * covered;
    const additionalCoverage = Math.max(0, wholeSummary.cpuCoveredMs - covered);
    verifyBounds(
      (wholeSummary.averageCpuPercent / 100) * wholeSummary.cpuCoveredMs,
      retainedIntegral,
      retainedIntegral + (wholeSummary.maxCpuPercent / 100) * additionalCoverage,
      'summary.averageCpuPercent',
    );
  }
};

const verifyMeasurementQuality = (result: Omit<RunResult, 'termination'>): void => {
  if ((result.summary.maxCpuPercent === null) !== (result.measurement.cpuQuality === 'unavailable'))
    invalid('measurement.cpuQuality', 'must match whole-run CPU availability');
  if (
    (result.summary.maxObservedRssBytes === null) !==
    (result.measurement.rssQuality === 'unavailable')
  )
    invalid('measurement.rssQuality', 'must match whole-run RSS availability');
  if (result.summary.cpuPartialIntervals > 0 && result.measurement.cpuQuality !== 'partial')
    invalid('measurement.cpuQuality', 'must mark partial CPU intervals');
  if (result.summary.rssPartialSamples > 0 && result.measurement.rssQuality !== 'partial')
    invalid('measurement.rssQuality', 'must mark partial RSS samples');
  const missingCpu = result.samples.some(
    (entry, index) =>
      (index > 0 || result.history.dropped > 0) && entry.observedCpuPercent === null,
  );
  const missingRss = result.samples.some((entry) => entry.observedRssBytes === null);
  if (missingCpu && result.measurement.cpuQuality === 'complete')
    invalid('measurement.cpuQuality', 'must mark missing CPU intervals');
  if (missingRss && result.measurement.rssQuality === 'complete')
    invalid('measurement.rssQuality', 'must mark missing RSS measurements');
};

const verifyDetailBudget = (result: Omit<RunResult, 'termination'>): void => {
  let detailRows = 0;
  for (const sample of result.samples) {
    if (!sample.processes) continue;
    for (const rows of [sample.processes.cpu, sample.processes.rss]) {
      detailRows += rows.length;
      if (rows.length > (result.measurement.topProcesses ?? 100))
        invalid('samples.processes', 'cannot exceed topProcesses');
    }
  }
  if (detailRows > 20_000) invalid('samples.processes', 'exceeds the retained detail row budget');
};

/**
 * Validates unknown data and constructs only the portable, public schema.
 * @param {unknown} value Value to validate.
 * @returns {Omit<RunResult, 'termination'>} Validated measurement evidence without termination fields.
 */
export const validateResultMeasurements = (value: unknown): Omit<RunResult, 'termination'> => {
  const input = record(value, 'result');
  if (input.schemaVersion !== 1)
    throw new RunChartError(
      ERROR_CODES.SCHEMA_VERSION,
      'Unsupported result schemaVersion; expected 1',
      { path: 'schemaVersion' },
    );
  const duration = number(input.durationMs, 'durationMs');
  const measurement = record(input.measurement, 'measurement');
  const maxSamples = integer(measurement.maxSamples, 'measurement.maxSamples', 2, 100_000);
  if (!Array.isArray(input.samples) || input.samples.length > maxSamples)
    invalid('samples', 'must be an array no longer than maxSamples');
  const samples = Array.from(input.samples as unknown[], (entry, index) =>
    validateSample(entry, index, duration),
  );
  const history = validateHistory(input.history, samples, maxSamples);
  if (!Array.isArray(measurement.diagnostics) || measurement.diagnostics.length > MAX_DIAGNOSTICS)
    invalid('measurement.diagnostics', `must be an array with at most ${MAX_DIAGNOSTICS} entries`);
  const startedAt = text(input.startedAt, 'startedAt', 64);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(startedAt) ||
    !Number.isFinite(Date.parse(startedAt)) ||
    new Date(startedAt).toISOString() !== startedAt
  )
    invalid('startedAt', 'must be a valid UTC ISO timestamp');
  const result: Omit<RunResult, 'termination'> = {
    schemaVersion: 1,
    toolVersion: text(input.toolVersion, 'toolVersion', 128),
    commandLabel: text(input.commandLabel, 'commandLabel', 4096),
    platform: text(input.platform, 'platform', 64),
    arch: text(input.arch, 'arch', 64),
    nodeVersion: text(input.nodeVersion, 'nodeVersion', 128),
    backend:
      input.backend === 'linux-proc' || input.backend === 'darwin-ps'
        ? input.backend
        : invalid('backend', 'must be linux-proc or darwin-ps'),
    startedAt,
    durationMs: duration,
    measurement: {
      intervalMs: integer(measurement.intervalMs, 'measurement.intervalMs', 100, 60_000),
      maxSamples,
      ...(measurement.topProcesses === undefined
        ? {}
        : { topProcesses: integer(measurement.topProcesses, 'measurement.topProcesses', 1, 100) }),
      cpuQuality: quality(measurement.cpuQuality, 'measurement.cpuQuality'),
      rssQuality: quality(measurement.rssQuality, 'measurement.rssQuality'),
      diagnostics: Array.from(measurement.diagnostics as unknown[], diagnostic),
    },
    samples,
    summary: summary(input.summary, duration, history.collected),
    history,
  };
  verifyMeasurementQuality(result);
  verifySummary(result);
  verifySummaryMetrics(result);
  verifyResultPeaks(result);
  verifyDetailBudget(result);
  return result;
};

/**
 * Validate spawned command evidence and its actual termination independently.
 * @param {unknown} value Value to validate.
 * @returns {RunResult} Validated portable run result.
 */
export const validateResult = (value: unknown): RunResult => {
  const input = record(value, 'result');
  const { measurement, samples, summary, history, ...metadata } = validateResultMeasurements(input);
  return {
    ...metadata,
    termination: validateTermination(input.termination),
    measurement,
    samples,
    summary,
    history,
  };
};

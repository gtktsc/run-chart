import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { ERROR_CODES, TOOL_VERSION } from '@constants';
import type { CommandSpec, RunResult } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import type {
  RepeatOptions,
  RepeatOutcome,
  RepeatRunner,
  SeriesAttempt,
  SeriesCompletion,
  SeriesResult,
} from '@model/series';
import { runCommand } from '@services/command/run';
import { errorExitCode, resultExitCode, successfulTermination } from '@services/command/status';
import { RunChartError } from '@services/errors';
import { observedCpuMs } from '@services/reporting/summary';
import { prepareTextFile } from '@services/serialization/files';
import { serializeResult } from '@services/serialization/serialize';
import { validateCommand } from '@services/validation/options';

import { normalizeRepeatOptions } from './options';
import { serializeSeries } from './serialize';
import { SERIES_MIN_COVERAGE, seriesStatistics } from './statistics';
import { seriesAttemptFile } from './validate';

const interrupted = (signal?: AbortSignal): SeriesCompletion => ({
  reason: 'interrupted',
  exitCode: signal?.reason === 'SIGINT' ? 130 : 143,
});

const failed = (
  reason: 'run-error' | 'artifact-error',
  cause: unknown,
  exitCode: number,
): SeriesCompletion => ({
  reason,
  exitCode: exitCode || 1,
  error:
    cause instanceof RunChartError
      ? {
          code: cause.code,
          message: safeTerminalText(cause.message, 512) || 'Series operation failed.',
        }
      : {
          code: reason === 'artifact-error' ? ERROR_CODES.IO : ERROR_CODES.SPAWN,
          message:
            reason === 'artifact-error'
              ? 'Cannot save series artifacts.'
              : 'Repeated command could not complete.',
        },
});

const completedAttempt = (
  result: RunResult,
  phase: SeriesAttempt['phase'],
  index: number,
  file: string | null,
): SeriesAttempt => ({
  phase,
  index,
  file,
  durationMs: result.durationMs,
  observedCpuMs: observedCpuMs(result),
  maxObservedRssBytes: result.summary.maxObservedRssBytes,
  cpuQuality: result.measurement.cpuQuality,
  rssQuality: result.measurement.rssQuality,
  cpuCoverageRatio: result.summary.cpuCoverageRatio,
  rssCoverageRatio:
    result.summary.rssAverage === undefined
      ? null
      : result.durationMs === 0
        ? 0
        : result.summary.rssAverage.coveredMs / result.durationMs,
  termination: result.termination,
});

const workloadCompletion = (result: RunResult): SeriesCompletion => ({
  reason: result.termination.timedOut
    ? 'timed-out'
    : result.termination.interrupted
      ? 'interrupted'
      : successfulTermination(result.termination)
        ? 'completed'
        : 'run-failed',
  exitCode: resultExitCode(result),
});

const finalCompletion = (completion: SeriesCompletion, signal?: AbortSignal): SeriesCompletion =>
  completion.reason === 'completed' && signal?.aborted ? interrupted(signal) : completion;

const createOutputDirectory = async (outputDir: string): Promise<void> => {
  try {
    await mkdir(outputDir, { mode: 0o700 });
  } catch (cause) {
    const exists = (cause as NodeJS.ErrnoException).code === 'EEXIST';
    throw new RunChartError(
      exists ? ERROR_CODES.FILE_EXISTS : ERROR_CODES.IO,
      exists
        ? 'Series output directory already exists; choose a new directory.'
        : 'Cannot create series output directory before execution.',
      { path: outputDir, cause },
    );
  }
};

const publishManifest = async (
  manifest: Awaited<ReturnType<typeof prepareTextFile>>,
  snapshot: () => SeriesResult,
  completion: SeriesCompletion,
): Promise<{ completion: SeriesCompletion; manifestSaved: boolean }> => {
  let manifestSaved = false;
  try {
    await manifest.publish(serializeSeries(snapshot()));
    manifestSaved = true;
  } catch (cause) {
    completion = failed('artifact-error', cause, completion.exitCode);
  } finally {
    try {
      await manifest.dispose();
    } catch (cause) {
      completion = failed('artifact-error', cause, completion.exitCode);
    }
  }
  return { completion, manifestSaved };
};

const executeAttempt = async (
  command: CommandSpec,
  normalized: ReturnType<typeof normalizeRepeatOptions>,
  run: RepeatRunner,
  phase: SeriesAttempt['phase'],
  index: number,
): Promise<{ completion: SeriesCompletion; attempt?: SeriesAttempt }> => {
  const { outputDir, runOptions } = normalized;
  let completion: SeriesCompletion = { reason: 'completed', exitCode: 0 };
  const filename = seriesAttemptFile(phase, index);
  let output: Awaited<ReturnType<typeof prepareTextFile>>;
  try {
    output = await prepareTextFile(join(outputDir, filename));
  } catch (cause) {
    return { completion: failed('artifact-error', cause, 1) };
  }
  let result: RunResult | undefined;
  let saved = false;
  try {
    if (runOptions.signal?.aborted) completion = interrupted(runOptions.signal);
    else {
      try {
        result = await run(command, runOptions, phase, index);
      } catch (cause) {
        completion =
          runOptions.signal?.aborted ||
          (cause instanceof RunChartError && cause.code === ERROR_CODES.ABORTED)
            ? interrupted(runOptions.signal)
            : failed('run-error', cause, errorExitCode(cause));
      }
      if (result) {
        completion = workloadCompletion(result);
        try {
          await output.publish(serializeResult(result));
          saved = true;
        } catch (cause) {
          completion = failed('artifact-error', cause, completion.exitCode);
        }
      }
    }
  } finally {
    try {
      await output.dispose();
    } catch (cause) {
      completion = failed('artifact-error', cause, completion.exitCode);
    }
  }
  return {
    completion,
    ...(result ? { attempt: completedAttempt(result, phase, index, saved ? filename : null) } : {}),
  };
};

/**
 * Execute an explicitly bounded series, retaining each result before starting the next workload.
 * @param {CommandSpec} command Program, arguments and spawn settings.
 * @param {RepeatOptions} options Repetition counts, output directory and execution settings.
 * @param {{ run?: RepeatRunner }} dependencies Optional command runner for controlled execution.
 * @returns {Promise<RepeatOutcome>} Series evidence, CLI status and manifest-save outcome.
 */
export const repeatCommandWithDependencies = async (
  command: CommandSpec,
  options: RepeatOptions,
  dependencies: { run?: RepeatRunner } = {},
): Promise<RepeatOutcome> => {
  validateCommand(command);
  const normalized = normalizeRepeatOptions(options);
  const { runs, warmup, outputDir, runOptions } = normalized;
  const run = dependencies.run ?? runCommand;
  const startedAt = new Date().toISOString();
  const commandLabel = safeTerminalText(runOptions.label ?? basename(command.program)) || 'command';
  await createOutputDirectory(outputDir);

  const attempts: SeriesAttempt[] = [];
  let completion: SeriesCompletion = { reason: 'completed', exitCode: 0 };
  const snapshot = (): SeriesResult => ({
    schemaVersion: 1,
    kind: 'series',
    toolVersion: TOOL_VERSION,
    commandLabel,
    startedAt,
    requested: { runs, warmup },
    attempts: [...attempts],
    completion,
    statisticsMinCoverage: SERIES_MIN_COVERAGE,
    statistics: seriesStatistics(attempts),
  });
  let manifest: Awaited<ReturnType<typeof prepareTextFile>>;
  try {
    manifest = await prepareTextFile(join(outputDir, 'series.json'));
  } catch (cause) {
    completion = failed('artifact-error', cause, 1);
    return { result: snapshot(), cliExitCode: completion.exitCode, manifestSaved: false };
  }

  for (let position = 0; position < warmup + runs; position++) {
    if (runOptions.signal?.aborted) {
      completion = interrupted(runOptions.signal);
      break;
    }
    const phase = position < warmup ? 'warmup' : 'measured';
    const index = position < warmup ? position + 1 : position - warmup + 1;
    const outcome = await executeAttempt(command, normalized, run, phase, index);
    completion = outcome.completion;
    if (outcome.attempt) attempts.push(outcome.attempt);
    if (completion.reason !== 'completed') break;
  }
  completion = finalCompletion(completion, runOptions.signal);

  const savedManifest = await publishManifest(manifest, snapshot, completion);
  completion = savedManifest.completion;
  const { manifestSaved } = savedManifest;
  return { result: snapshot(), cliExitCode: completion.exitCode, manifestSaved };
};

/**
 * Run independent sequential workloads with private artifacts and no implicit warmup or retry.
 * @param {CommandSpec} command Program, arguments and spawn settings.
 * @param {RepeatOptions} options Repetition counts, output directory and execution settings.
 * @returns {Promise<RepeatOutcome>} Series evidence, CLI status and manifest-save outcome.
 */
export const repeatCommand = (
  command: CommandSpec,
  options: RepeatOptions,
): Promise<RepeatOutcome> => repeatCommandWithDependencies(command, options);

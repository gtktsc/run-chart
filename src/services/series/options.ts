import { ERROR_CODES } from '@constants';
import type { RepeatOptions } from '@model/series';
import { RunChartError } from '@services/errors';
import { integerOption, normalizeRunOptions } from '@services/validation/options';

/**
 * Bound invocation counts and validate execution controls before creating any artifacts.
 * @param {RepeatOptions} options Repetition counts, output directory and execution settings.
 * @returns {{ runs: number; warmup: number; outputDir: string; runOptions: Readonly<{ intervalMs?: number; maxSamples?: number; stdio?: "inherit" | "quiet"; label?: string; signal?: AbortSignal; timeoutMs?: number; topProcesses?: number; }>; }} Validated repetition counts, output directory and execution settings.
 */
export const normalizeRepeatOptions = (options: RepeatOptions) => {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Repeat options must be an object.');
  if (
    Object.keys(options).some((key) => !['runs', 'warmup', 'outputDir', 'runOptions'].includes(key))
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Repeat options contain an unknown option.',
    );
  const runs = integerOption(options.runs, 'runs', 1, 1000);
  const warmup = integerOption(options.warmup ?? 0, 'warmup', 0, 1000);
  if (
    typeof options.outputDir !== 'string' ||
    !options.outputDir ||
    options.outputDir.includes('\0')
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'outputDir requires a nonempty path without NUL.',
    );
  normalizeRunOptions(options.runOptions);
  return { runs, warmup, outputDir: options.outputDir, runOptions: options.runOptions ?? {} };
};

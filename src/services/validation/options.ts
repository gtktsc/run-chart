import { DEFAULT_INTERVAL_MS, DEFAULT_MAX_SAMPLES, ERROR_CODES } from '@constants';
import type { CommandSpec, RunOptions } from '@model';
import { RunChartError } from '@services/errors';

const invalid = (path: string, message: string): never => {
  throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, message, { path });
};

/**
 * Validate bounded integer options at CLI and API boundaries.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @param {number} min Inclusive minimum value.
 * @param {number} max Inclusive maximum value.
 * @returns {number} Validated integer.
 */
export const integerOption = (value: unknown, path: string, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(path, `${path} must be an integer between ${min} and ${max}.`);
  }
  return value as number;
};

const isText = (value: unknown): value is string =>
  typeof value === 'string' && !value.includes('\0');

const validateEnvironment = (env: CommandSpec['env']): void => {
  if (env !== undefined) {
    if (!env || typeof env !== 'object' || Array.isArray(env))
      invalid('command.env', 'env must be an object of string overrides.');
    for (const [key, value] of Object.entries(env)) {
      if (!key || key.includes('=') || !isText(key) || (value !== undefined && !isText(value)))
        invalid('command.env', 'env contains an invalid key or value.');
    }
  }
};

/**
 * Reject invalid spawn inputs without modifying the user's argument array.
 * @param {CommandSpec} command Program, arguments and spawn settings.
 */
export const validateCommand = (command: CommandSpec): void => {
  if (!command || typeof command !== 'object') invalid('command', 'A command is required.');
  if (!isText(command.program) || command.program.length === 0)
    invalid('command.program', 'program must be a nonempty string without NUL.');
  if (!Array.isArray(command.args) || [...command.args].some((argument) => !isText(argument)))
    invalid('command.args', 'args must be an array of strings without NUL.');
  if (command.cwd !== undefined && (!isText(command.cwd) || command.cwd.length === 0))
    invalid('command.cwd', 'cwd must be a nonempty path without NUL.');
  validateEnvironment(command.env);
};

/**
 * Normalize run controls without touching command arguments or environment.
 * @param {RunOptions} options Sampling, output and cancellation controls.
 * @returns {{ intervalMs: number; maxSamples: number; stdio: "inherit" | "quiet"; label: string | undefined; signal: AbortSignal | undefined; timeoutMs: number | undefined; topProcesses: number | undefined; }} Validated execution controls with defaults applied.
 */
export const normalizeRunOptions = (options: RunOptions = {}) => {
  if (!options || typeof options !== 'object') invalid('options', 'options must be an object.');
  const intervalMs = integerOption(
    options.intervalMs ?? DEFAULT_INTERVAL_MS,
    'intervalMs',
    100,
    60000,
  );
  const maxSamples = integerOption(
    options.maxSamples ?? DEFAULT_MAX_SAMPLES,
    'maxSamples',
    2,
    100000,
  );
  const stdio = options.stdio ?? 'inherit';
  if (stdio !== 'inherit' && stdio !== 'quiet') invalid('stdio', 'stdio must be inherit or quiet.');
  if (options.label !== undefined && typeof options.label !== 'string')
    invalid('label', 'label must be a string.');
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal))
    invalid('signal', 'signal must be an AbortSignal.');
  const timeoutMs =
    options.timeoutMs === undefined
      ? undefined
      : integerOption(options.timeoutMs, 'timeoutMs', 1, 2147483647);
  const topProcesses =
    options.topProcesses === undefined
      ? undefined
      : integerOption(options.topProcesses, 'topProcesses', 1, 100);
  return {
    intervalMs,
    maxSamples,
    stdio,
    label: options.label,
    signal: options.signal,
    timeoutMs,
    topProcesses,
  };
};

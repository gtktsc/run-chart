import { spawn as nodeSpawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

import { ERROR_CODES } from '@constants';
import type { CommandSpec, RunOptions } from '@model';
import { RunChartError } from '@services/errors';
import { createBackend } from '@services/sampling/backends';
import { createDiagnostics } from '@services/sampling/diagnostics';
import { normalizeRunOptions, validateCommand } from '@services/validation/options';

import type { PreparedCommandContext, RunDependencies, Scheduler } from './types';

const defaultScheduler: Scheduler = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Translate spawn failures into stable command error categories.
 *
 * @param {unknown} cause Original operational or spawn failure.
 * @returns {RunChartError} Stable command error preserving the original cause.
 */
export const spawnError = (cause: unknown) => {
  const code = (cause as NodeJS.ErrnoException).code;
  if (code === 'ENOENT')
    return new RunChartError(ERROR_CODES.NOT_FOUND, 'Program or working directory was not found.', {
      cause,
    });
  if (code === 'EACCES' || code === 'EPERM')
    return new RunChartError(ERROR_CODES.NOT_EXECUTABLE, 'Program could not be executed.', {
      cause,
    });
  return new RunChartError(ERROR_CODES.SPAWN, 'Command could not be started.', { cause });
};

/**
 * Validate command input and resolve production or injected resources.
 *
 * @param {CommandSpec} command Program, literal arguments, and optional execution environment.
 * @param {RunOptions} options Execution or observation settings.
 * @param {RunDependencies} dependencies Injected runtime operations and sample observer.
 * @returns {PreparedCommandContext} Validated command settings and resolved runtime resources.
 */
export const createRunContext = (
  command: CommandSpec,
  options: RunOptions,
  dependencies: RunDependencies,
) => {
  validateCommand(command);
  const normalized = normalizeRunOptions(options);
  const assertNotAborted = () => {
    if (normalized.signal?.aborted)
      throw new RunChartError(ERROR_CODES.ABORTED, 'Run aborted before command start.');
  };
  assertNotAborted();
  const backend = dependencies.backend ?? createBackend();
  const now = dependencies.now ?? (() => performance.now());
  const scheduler = dependencies.scheduler ?? defaultScheduler;
  const diagnostics = createDiagnostics();
  return { command, normalized, backend, now, scheduler, diagnostics, assertNotAborted };
};

/**
 * Capture command start times immediately before synchronous spawn.
 *
 * @param {PreparedCommandContext} prepared Validated command resources resolved before execution.
 * @param {RunDependencies} dependencies Injected runtime operations and sample observer.
 * @returns {CommandContext} Command resources with wall-clock and monotonic start times.
 */
export const startRunContext = (
  prepared: PreparedCommandContext,
  dependencies: RunDependencies,
) => {
  const { now } = prepared;

  const startedAt = (dependencies.wallNow?.() ?? new Date()).toISOString();
  const started = now();
  return { ...prepared, startedAt, started };
};

/**
 * Start a detached command using the validated execution options.
 *
 * @param {PreparedCommandContext} prepared Validated command resources resolved before execution.
 * @param {RunDependencies} dependencies Injected runtime operations and sample observer.
 * @returns {ChildProcess} New detached child process.
 */
export const spawnPreparedCommand = (
  prepared: PreparedCommandContext,
  dependencies: RunDependencies,
) => {
  const { command, normalized } = prepared;
  return (dependencies.spawn ?? nodeSpawn)(command.program, [...command.args], {
    cwd: command.cwd,
    env: command.env === undefined ? process.env : { ...process.env, ...command.env },
    shell: false,
    detached: true,
    stdio:
      dependencies.stdio ??
      (normalized.stdio === 'quiet' ? ['inherit', 'ignore', 'ignore'] : 'inherit'),
  });
};

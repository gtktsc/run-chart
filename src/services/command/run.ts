import { basename } from 'node:path';

import { ERROR_CODES, TOOL_VERSION } from '@constants';
import type { CommandSpec, RunOptions, RunResult } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import { RunChartError } from '@services/errors';
import { startCollection } from '@services/sampling/collect';
import { createHistory } from '@services/sampling/history';
import type { HistoryState } from '@services/sampling/types';

import { verifyGroupOwnership } from './group-ownership';
import { createLifecycle, signalOwnedGroup } from './lifecycle';
import { createRunContext, spawnError, spawnPreparedCommand, startRunContext } from './run-context';

import type { CommandContext, PreparedCommandContext, RunDependencies } from './types';

const finishRun = (
  context: CommandContext & { history: HistoryState },
  durationMs: number,
  termination: RunResult['termination'],
  collection: ReturnType<typeof startCollection> | undefined,
): RunResult => {
  const { command, normalized, backend, diagnostics, history, startedAt } = context;
  const result = history.finish(durationMs);
  if (!termination.interrupted && (collection?.observedChildren() ?? 0) > 0)
    diagnostics.add(
      'CHILDREN_MAY_REMAIN',
      'Previously observed descendants may still be running after the leader exited; they were not killed.',
    );
  if (result.summary.averageCpuPercent === null)
    diagnostics.add('CPU_UNAVAILABLE', 'No comparable CPU interval was observed.');
  if (result.summary.maxObservedRssBytes === null)
    diagnostics.add('RSS_UNAVAILABLE', 'No RSS observation was available.');
  return {
    schemaVersion: 1,
    toolVersion: TOOL_VERSION,
    commandLabel: safeTerminalText(normalized.label ?? basename(command.program)) || 'command',
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    backend: backend.name,
    startedAt,
    durationMs,
    termination,
    measurement: {
      intervalMs: normalized.intervalMs,
      maxSamples: normalized.maxSamples,
      ...(normalized.topProcesses === undefined ? {} : { topProcesses: normalized.topProcesses }),
      cpuQuality: result.cpuQuality,
      rssQuality: result.rssQuality,
      diagnostics: diagnostics.values(),
    },
    samples: result.samples,
    summary: result.summary,
    history: result.history,
  };
};

const executeCommand = async (
  prepared: PreparedCommandContext,
  dependencies: RunDependencies,
): Promise<RunResult> => {
  const context = startRunContext(prepared, dependencies);
  const { normalized, backend, now, scheduler, diagnostics, started } = context;
  let child;
  try {
    child = spawnPreparedCommand(prepared, dependencies);
  } catch (cause) {
    await backend.dispose();
    throw spawnError(cause);
  }
  const history = createHistory(normalized.maxSamples);
  let collection: ReturnType<typeof startCollection> | undefined;
  const verifyGroup = async () => {
    // A live ChildProcess still anchors the detached group created by this invocation.
    if (child.exitCode === null && child.signalCode === null) return true;
    await collection?.stop();
    const snapshot = await backend.snapshot();
    return verifyGroupOwnership(snapshot, child.pid, collection?.groupIdentity(), diagnostics.add);
  };
  const lifecycle = createLifecycle(
    child,
    scheduler,
    dependencies.signalGroup ?? signalOwnedGroup,
    diagnostics.add,
    verifyGroup,
  );
  let ended = started;
  let exitCode: number | null = null;
  let exitSignal: string | null = null;
  let failure: unknown;
  let timeout: unknown;
  let timedOut = false;
  const clearDeadline = () => {
    if (timeout !== undefined) scheduler.clear(timeout);
    timeout = undefined;
  };
  const interrupt = (signal: 'SIGINT' | 'SIGTERM', deadline = false) => {
    if (!lifecycle.termination().interrupted) timedOut = deadline;
    clearDeadline();
    lifecycle.interrupt(signal);
  };
  let resolveExit!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });
  const onError = (cause: Error) => {
    clearDeadline();
    failure = cause;
    ended = now();
    void collection?.stop();
    resolveExit();
  };
  const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
    clearDeadline();
    exitCode = code;
    exitSignal = signal;
    ended = now();
    void collection?.finish(ended);
    resolveExit();
  };
  const onSpawn = () => {
    if (child.pid === undefined) return;
    if (normalized.timeoutMs !== undefined && !lifecycle.termination().interrupted)
      timeout = scheduler.set(
        () => interrupt('SIGTERM', true),
        Math.max(1, normalized.timeoutMs - (now() - started)),
      );
    collection = startCollection({
      backend,
      pid: child.pid,
      started,
      intervalMs: normalized.intervalMs,
      now,
      scheduler,
      history,
      diagnostics,
      onSample: dependencies.onSample,
      topProcesses: normalized.topProcesses,
    });
  };
  child.once('error', onError);
  child.once('exit', onExit);
  child.once('spawn', onSpawn);
  const abort = () => interrupt(normalized.signal?.reason === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
  normalized.signal?.addEventListener('abort', abort);
  const unsubscribe = dependencies.subscribeInterrupt?.((signal) => interrupt(signal));
  if (normalized.signal?.aborted) abort();
  try {
    await exited;
    await collection?.finish(ended);
    await lifecycle.waitForStop();
    if (failure) throw spawnError(failure);
    return finishRun(
      { ...context, history },
      Math.max(0, ended - started),
      {
        exitCode,
        signal: exitSignal,
        ...lifecycle.termination(),
        timedOut,
      },
      collection,
    );
  } finally {
    clearDeadline();
    normalized.signal?.removeEventListener('abort', abort);
    child.removeListener('error', onError);
    child.removeListener('exit', onExit);
    child.removeListener('spawn', onSpawn);
    unsubscribe?.();
    lifecycle.dispose();
    await collection?.stop();
    await backend.dispose();
  }
};

/**
 * Internal injectable execution boundary; public API uses production dependencies.
 *
 * @param {CommandSpec} command Program, literal arguments, and optional execution environment.
 * @param {RunOptions} [options] Execution or observation settings.
 * @param {RunDependencies} [dependencies] Injected runtime operations and sample observer.
 * @returns {Promise<RunResult>} Final observations after command exit and owned cleanup.
 */
export const runCommandWithDependencies = async (
  command: CommandSpec,
  options: RunOptions = {},
  dependencies: RunDependencies = {},
): Promise<RunResult> => {
  const prepared = createRunContext(command, options, dependencies);
  const { backend, normalized, assertNotAborted } = prepared;
  try {
    await backend.preflight(normalized.signal);
    assertNotAborted();
  } catch (cause) {
    await backend.dispose();
    if (cause instanceof RunChartError) throw cause;
    assertNotAborted();
    throw new RunChartError(
      ERROR_CODES.PREFLIGHT,
      'Resource backend preflight failed; command was not started.',
      { cause },
    );
  }

  return executeCommand(prepared, dependencies);
};

/**
 * Run a direct command and return observations, including nonzero child exits. Installs no global handlers.
 *
 * @param {CommandSpec} command Program, literal arguments, and optional execution environment.
 * @param {RunOptions} [options] Execution or observation settings.
 * @returns {Promise<RunResult>} Final observations, including nonzero command exits.
 */
export const runCommand = (command: CommandSpec, options?: RunOptions): Promise<RunResult> =>
  runCommandWithDependencies(command, options);

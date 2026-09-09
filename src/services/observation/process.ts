import { performance } from 'node:perf_hooks';

import { ERROR_CODES, TOOL_VERSION } from '@constants';
import { safeTerminalText } from '@helpers/terminal-text';
import type {
  ObservationOptions,
  ObservationResult,
  ObservationStopReason,
  ObservationTarget,
  ProcessObservation,
} from '@model/observation';
import { RunChartError } from '@services/errors';
import { startCollection } from '@services/sampling/collect';
import { createDiagnostics } from '@services/sampling/diagnostics';
import { createHistory } from '@services/sampling/history';
import { processIdentity } from '@services/sampling/process-details';

import { createLiveChannel } from './channel';
import { prepareObservation } from './process-context';

import type { ObservationCompletion, ObservationContext, ObservationDependencies } from './types';

const finishObservation = (
  context: ObservationContext,
  completion: ObservationCompletion,
): ObservationResult => {
  const { pid, durationMs, normalized, backend } = context;
  const { elapsed, history, diagnostics, startedAt, processId, reason } = completion;
  const result = history.finish(elapsed);
  if (result.summary.averageCpuPercent === null)
    diagnostics.add('CPU_UNAVAILABLE', 'No comparable CPU interval was observed.');
  if (result.summary.maxObservedRssBytes === null)
    diagnostics.add('RSS_UNAVAILABLE', 'No RSS observation was available.');
  return {
    kind: 'observation',
    schemaVersion: 1,
    toolVersion: TOOL_VERSION,
    commandLabel: safeTerminalText(normalized.label ?? `PID ${pid}`) || `PID ${pid}`,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    backend: backend.name,
    startedAt,
    durationMs: elapsed,
    target: { pid, processId },
    observation: { reason, requestedDurationMs: durationMs },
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

const collectProcess = async (
  target: ObservationTarget,
  options: ObservationOptions,
  dependencies: ObservationDependencies,
): Promise<ObservationResult> => {
  const context = prepareObservation(target, options, dependencies);
  const { backend, normalized, assertNotAborted } = context;
  try {
    await backend.preflight(normalized.signal);
    assertNotAborted();
  } catch (cause) {
    await backend.dispose();
    assertNotAborted();
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(
      ERROR_CODES.PREFLIGHT,
      'Resource backend preflight failed; observation was not started.',
      { cause },
    );
  }
  return collectPreparedProcess(context, dependencies);
};

const collectPreparedProcess = async (
  context: ObservationContext,
  dependencies: ObservationDependencies,
): Promise<ObservationResult> => {
  const { pid, durationMs, backend, normalized } = context;
  const now = dependencies.now ?? (() => performance.now());
  const scheduler = dependencies.scheduler ?? {
    set: (callback: () => void, delay: number) => setTimeout(callback, delay),
    clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const startedAt = (dependencies.wallNow?.() ?? new Date()).toISOString();
  const started = now();
  const diagnostics = createDiagnostics();
  const history = createHistory(normalized.maxSamples);
  let processId: string | null = null;
  let rootStartId: string | undefined;
  let reason: ObservationStopReason | undefined;
  let ended = started;
  let collection: ReturnType<typeof startCollection> | undefined;
  let deadline: unknown;
  let resolveStopped!: () => void;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });
  const finish = (why: ObservationStopReason) => {
    if (reason !== undefined) return;
    reason = why;
    ended = now();
    if (deadline !== undefined) scheduler.clear(deadline);
    deadline = undefined;
    void collection?.stop();
    resolveStopped();
  };
  const checkDeadline = () => {
    if (reason !== undefined) return;
    const remaining = durationMs - (now() - started);
    if (remaining > 0) {
      deadline = scheduler.set(checkDeadline, Math.ceil(remaining));
      return;
    }
    finish('duration-elapsed');
  };
  const abort = () => finish('requested-stop');
  normalized.signal?.addEventListener('abort', abort);
  try {
    if (normalized.signal?.aborted) abort();
    if (reason === undefined) {
      deadline = scheduler.set(checkDeadline, durationMs);
      collection = startCollection({
        backend,
        pid,
        started,
        intervalMs: normalized.intervalMs,
        now,
        scheduler,
        history,
        diagnostics,
        includeGroup: false,
        topProcesses: normalized.topProcesses,
        onSample: dependencies.onSample,
        onSnapshot: (snapshot) => {
          const root = snapshot.processes.find((reading) => reading.pid === pid);
          if (rootStartId === undefined) {
            if (!root || /^[ZXx]/.test(root.state)) {
              diagnostics.add(
                'TARGET_UNAVAILABLE',
                'The initial target identity was unavailable; no exit status is known.',
              );
              finish('target-unavailable');
              return false;
            }
            rootStartId = root.startId;
            processId = processIdentity(root);
          } else if (root && root.startId !== rootStartId) {
            finish('identity-changed');
            return false;
          } else if (
            (root && /^[ZXx]/.test(root.state)) ||
            (!root && !snapshot.issues.some((issue) => issue.pid === pid || issue.pid === null))
          ) {
            finish('target-exited');
            return false;
          }
          return true;
        },
      });
    }
    await stopped;
    await collection?.stop();
    const elapsed = Math.max(0, ended - started);
    return finishObservation(context, {
      elapsed,
      history,
      diagnostics,
      startedAt,
      processId,
      reason: reason!,
    });
  } finally {
    if (deadline !== undefined) scheduler.clear(deadline);
    normalized.signal?.removeEventListener('abort', abort);
    await collection?.stop();
    await backend.dispose();
  }
};

/**
 * Internal dependency boundary. This lifecycle has no spawn or target-signaling capability.
 *
 * @param {ObservationTarget} target Existing process identifier and requested observation duration.
 * @param {ObservationOptions} [options] Execution or observation settings.
 * @param {ObservationDependencies} [dependencies] Injected runtime operations and sample observer.
 * @returns {ProcessObservation} Live samples and a final result without target signaling.
 */
export const observeProcessWithDependencies = (
  target: ObservationTarget,
  options: ObservationOptions = {},
  dependencies: ObservationDependencies = {},
): ProcessObservation => {
  const channel = createLiveChannel();
  const result = collectProcess(target, options, {
    ...dependencies,
    onSample: (sample, sequence) => {
      channel.publish(sample, sequence);
      dependencies.onSample?.(sample, sequence);
    },
  });
  void result.then(channel.close, channel.close);
  return { samples: channel.samples, result };
};

/**
 * Observe an existing process tree until its deadline, disappearance, or caller cancellation.
 *
 * @param {ObservationTarget} target Existing process identifier and requested observation duration.
 * @param {ObservationOptions} [options] Execution or observation settings.
 * @returns {ProcessObservation} Live samples and a final result describing why observation stopped.
 */
export const observeProcess = (
  target: ObservationTarget,
  options?: ObservationOptions,
): ProcessObservation => observeProcessWithDependencies(target, options);

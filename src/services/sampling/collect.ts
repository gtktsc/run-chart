import type { Sample } from '@model';
import type { Scheduler } from '@services/command/types';

import { createAggregator } from './aggregate';
import { retainGroupIdentities } from './group-identities';
import { createProcessTree } from './process-tree';

import type { DiagnosticStore, HistoryState, ProcessSnapshot, SamplingBackend } from './types';

/**
 * Run snapshots serially, measuring actual intervals. Finishing lets a read already in flight
 * complete; stopping cancels in-flight OS helpers.
 *
 * @param {Function} options Execution or observation settings.
 * @returns {object} Collection finish, stop, child-count, and retained group-identity operations.
 */
export const startCollection = (options: {
  backend: SamplingBackend;
  pid: number;
  started: number;
  intervalMs: number;
  now: () => number;
  scheduler: Scheduler;
  history: HistoryState;
  diagnostics: DiagnosticStore;
  onSample?: (sample: Sample, sequence: number) => void;
  topProcesses?: number;
  includeGroup?: boolean;
  onSnapshot?: (snapshot: ProcessSnapshot) => boolean;
}) => {
  const { backend, pid, started, intervalMs, now, scheduler, history, diagnostics } = options;
  const tree = createProcessTree(pid, [process.pid], { includeGroup: options.includeGroup });
  const aggregate = createAggregator(options.topProcesses);
  const controller = new AbortController();
  let timer: unknown;
  let stopped = false;
  // Set when the target ends: nothing new is scheduled, but a read already in flight may still count.
  let endedAt: number | undefined;
  let running: Promise<void> = Promise.resolve();
  let lastChildren = 0;
  let rootIdentity: string | undefined;
  let groupIdentities = new Map<number, string>();
  let expected = started;
  let sequence = 0;
  const record = (sample: Sample) => {
    history.add(sample);
    sequence += 1;
    try {
      options.onSample?.(structuredClone(sample), sequence);
    } catch {
      diagnostics.add('SAMPLE_SINK_FAILED', 'A sample observer failed; collection continued.');
    }
  };

  // A read that outlives the target belongs to the run only if it still saw the live root.
  const outlivedRoot = (snapshot: ProcessSnapshot): boolean =>
    endedAt !== undefined &&
    !snapshot.processes.some(
      (reading) =>
        reading.pid === pid &&
        !/^[ZXx]/.test(reading.state) &&
        (rootIdentity === undefined || reading.startId === rootIdentity),
    );

  const collect = async () => {
    const begin = now();
    try {
      const snapshot = await backend.snapshot(controller.signal);
      if (stopped || outlivedRoot(snapshot)) return;
      if (options.onSnapshot?.(snapshot) === false) {
        stopped = true;
        return;
      }
      rootIdentity ??= snapshot.processes.find((reading) => reading.pid === pid)?.startId;
      groupIdentities = retainGroupIdentities(pid, snapshot, groupIdentities);
      const selected = tree.select(snapshot);
      lastChildren = selected.processes.filter((row) => row.pid !== pid).length;
      if (selected.partial)
        diagnostics.add('PARTIAL_TREE', 'Some observed processes could not be read or compared.');
      if (selected.processes.length === 0)
        diagnostics.add('TARGET_NOT_VISIBLE', 'No target processes were visible in a snapshot.');
      record(
        aggregate.sample(
          selected,
          Math.max(0, begin - started),
          // The run ends with the target, so collection time after that is not counted.
          Math.max(0, Math.min(now(), endedAt ?? Infinity) - begin),
          Math.max(0, begin - expected),
        ),
      );
    } catch {
      if (stopped || endedAt !== undefined) return;
      diagnostics.add(
        'SNAPSHOT_FAILED',
        'A resource snapshot failed; command execution continued.',
      );
      aggregate.reset();
      record(
        aggregate.sample(
          { processes: [], partial: true },
          Math.max(0, begin - started),
          Math.max(0, now() - begin),
          Math.max(0, begin - expected),
        ),
      );
    } finally {
      if (!stopped && endedAt === undefined) {
        expected = begin + intervalMs;
        timer = scheduler.set(
          () => {
            running = collect();
          },
          Math.max(0, expected - now()),
        );
      }
    }
  };
  running = collect();
  return {
    finish: (ended: number) => {
      if (!stopped && endedAt === undefined) {
        endedAt = ended;
        if (timer !== undefined) scheduler.clear(timer);
      }
      return running;
    },
    stop: () => {
      if (!stopped) {
        stopped = true;
        if (timer !== undefined) scheduler.clear(timer);
        controller.abort();
      }
      return running;
    },
    observedChildren: () => lastChildren,
    groupIdentity: () => ({ rootIdentity, members: groupIdentities }),
  };
};

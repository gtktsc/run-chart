import type { Sample } from '@model';
import type { Scheduler } from '@services/command/types';

import { createAggregator } from './aggregate';
import { retainGroupIdentities } from './group-identities';
import { createProcessTree } from './process-tree';

import type { DiagnosticStore, HistoryState, ProcessSnapshot, SamplingBackend } from './types';

/**
 * Run snapshots serially, measuring actual intervals and canceling in-flight OS helpers on exit.
 *
 * @param {Function} options Execution or observation settings.
 * @returns {object} Collection stop, child-count, and retained group-identity operations.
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

  const collect = async () => {
    const begin = now();
    try {
      const snapshot = await backend.snapshot(controller.signal);
      if (stopped) return;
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
          Math.max(0, now() - begin),
          Math.max(0, begin - expected),
        ),
      );
    } catch {
      if (stopped) return;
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
      if (!stopped) {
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

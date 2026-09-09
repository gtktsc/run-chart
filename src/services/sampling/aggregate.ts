import type { Sample } from '@model';

import { processDetails } from './process-details';

import type { AggregateTotals, ProcessReading, SelectedTree } from './types';

const cpuDelta = (
  reading: ProcessReading,
  before: ProcessReading | undefined,
  metric: 'cpuTimeMs' | 'cpuUserTimeMs' | 'cpuSystemTimeMs',
): number | null => {
  const current = reading[metric];
  const previous = before?.[metric];
  if (
    before?.startId !== reading.startId ||
    typeof current !== 'number' ||
    typeof previous !== 'number' ||
    !(current >= previous)
  )
    return null;
  return current - previous;
};

const percent = (delta: number, pairs: number, intervalMs: number | null): number | null =>
  pairs > 0 && intervalMs !== null && intervalMs > 0 ? (100 * delta) / intervalMs : null;

const addReading = (
  totals: AggregateTotals,
  reading: ProcessReading,
  before: ProcessReading | undefined,
  intervalMs: number | null,
): void => {
  if (reading.rssBytes !== null) {
    totals.rssSum += reading.rssBytes;
    totals.rssReadings += 1;
  }
  const delta = cpuDelta(reading, before, 'cpuTimeMs');
  if (delta === null) {
    totals.cpuPartial = true;
    totals.processCpu?.set(reading.pid, null);
  } else {
    totals.cpuDelta += delta;
    totals.pairs += 1;
    totals.processCpu?.set(reading.pid, percent(delta, 1, intervalMs));
  }
  const userDelta = cpuDelta(reading, before, 'cpuUserTimeMs');
  const systemDelta = cpuDelta(reading, before, 'cpuSystemTimeMs');
  if (userDelta === null || systemDelta === null) totals.breakdownPartial = true;
  else {
    totals.userDelta += userDelta;
    totals.systemDelta += systemDelta;
    totals.breakdownPairs += 1;
  }
};

const cpuBreakdown = (
  totals: AggregateTotals,
  intervalMs: number | null,
): Sample['cpuBreakdown'] => {
  const userPercent = percent(totals.userDelta, totals.breakdownPairs, intervalMs);
  const systemPercent = percent(totals.systemDelta, totals.breakdownPairs, intervalMs);
  const valid =
    userPercent !== null &&
    systemPercent !== null &&
    Number.isFinite(userPercent) &&
    Number.isFinite(systemPercent);
  return {
    userPercent: valid ? userPercent : null,
    systemPercent: valid ? systemPercent : null,
    quality: !valid ? 'unavailable' : totals.breakdownPartial ? 'partial' : 'complete',
  };
};

const sampleMetrics = (totals: AggregateTotals, tree: SelectedTree, intervalMs: number | null) => {
  const cpu = percent(totals.cpuDelta, totals.pairs, intervalMs);
  const observedCpuPercent = cpu !== null && Number.isFinite(cpu) ? cpu : null;
  const observedRssBytes =
    totals.rssReadings > 0 && Number.isSafeInteger(totals.rssSum) ? totals.rssSum : null;
  return {
    observedCpuPercent,
    observedRssBytes,
    cpuBreakdown: cpuBreakdown(totals, intervalMs),
    cpuQuality:
      observedCpuPercent === null ? 'unavailable' : totals.cpuPartial ? 'partial' : 'complete',
    rssQuality:
      observedRssBytes === null
        ? 'unavailable'
        : tree.partial || totals.rssReadings !== tree.processes.length
          ? 'partial'
          : 'complete',
  } as const;
};

/**
 * Compare individual identities between adjacent snapshots; never subtract tree totals.
 *
 * @param {number} [topProcesses] Maximum contributors retained for each metric.
 * @returns {object} Identity-aware interval sampling and comparison reset operations.
 */
export const createAggregator = (
  topProcesses?: number,
): {
  sample: (
    tree: SelectedTree,
    elapsedMs: number,
    collectionDurationMs: number,
    schedulingDelayMs: number,
  ) => Sample;
  reset: () => void;
} => {
  let previous = new Map<number, ProcessReading>();
  let previousElapsed: number | null = null;
  let previousPartial = false;

  return {
    reset: () => {
      previous.clear();
      previousElapsed = null;
      previousPartial = false;
    },
    sample: (tree, elapsedMs, collectionDurationMs, schedulingDelayMs) => {
      const intervalMs = previousElapsed === null ? null : elapsedMs - previousElapsed;
      const partial = tree.partial || previousPartial || previous.size !== tree.processes.length;
      const totals: AggregateTotals = {
        cpuDelta: 0,
        pairs: 0,
        userDelta: 0,
        systemDelta: 0,
        breakdownPairs: 0,
        rssSum: 0,
        rssReadings: 0,
        cpuPartial: partial,
        breakdownPartial: partial,
        processCpu: topProcesses === undefined ? undefined : new Map<number, number | null>(),
      };
      const current = new Map<number, ProcessReading>();
      for (const reading of tree.processes) {
        current.set(reading.pid, reading);
        addReading(totals, reading, previous.get(reading.pid), intervalMs);
      }
      const metrics = sampleMetrics(totals, tree, intervalMs);
      previous = current;
      previousElapsed = elapsedMs;
      previousPartial = tree.partial;
      return {
        elapsedMs,
        intervalMs,
        ...metrics,
        observedProcessCount: tree.processes.length,
        collectionDurationMs,
        schedulingDelayMs,
        ...(topProcesses === undefined || !totals.processCpu
          ? {}
          : { processes: processDetails(tree.processes, totals.processCpu, topProcesses) }),
      };
    },
  };
};

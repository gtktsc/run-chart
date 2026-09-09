import type { Sample } from '@model';

import { createHistoryStatistics } from './history-statistics';

import type { HistoryState, RetainedSample } from './types';

const MAX_DETAIL_ROWS = 20_000;

/**
 * Retain a ring buffer while updating statistics over every observed sample.
 *
 * @param {number} maxSamples Maximum observations retained in the history ring.
 * @returns {HistoryState} Bounded retained samples and full-run summary operations.
 */
export const createHistory = (maxSamples: number): HistoryState => {
  const samples: RetainedSample[] = [];
  const detailRows = new Map<RetainedSample, number>();
  let retainedDetailRows = 0;
  let processDetailsDropped = 0;
  let cursor = 0;
  const statistics = createHistoryStatistics();
  return {
    add: (sample: Sample) => {
      statistics.add(sample);
      const saved: RetainedSample = structuredClone(sample);
      if (saved.processes) {
        const rows = saved.processes.cpu.length + saved.processes.rss.length;
        if (rows > 0) {
          detailRows.set(saved, rows);
          retainedDetailRows += rows;
        }
      }
      if (samples.length < maxSamples) samples.push(saved);
      else {
        const evicted = samples[cursor]!;
        retainedDetailRows -= detailRows.get(evicted) ?? 0;
        detailRows.delete(evicted);
        samples[cursor] = saved;
        cursor = (cursor + 1) % maxSamples;
      }
      while (retainedDetailRows > MAX_DETAIL_ROWS) {
        const [oldest, rows] = detailRows.entries().next().value!;
        delete oldest.processes;
        detailRows.delete(oldest);
        retainedDetailRows -= rows;
        processDetailsDropped += 1;
      }
    },
    finish: (durationMs) => {
      const retained = [...samples.slice(cursor), ...samples.slice(0, cursor)].map((sample) => ({
        ...sample,
      }));
      const collected = statistics.collected();
      return {
        ...statistics.finish(durationMs),
        samples: retained,
        history: {
          collected,
          retained: retained.length,
          dropped: collected - retained.length,
          ...(processDetailsDropped > 0 ? { processDetailsDropped } : {}),
          fromElapsedMs: retained[0]?.elapsedMs ?? null,
          toElapsedMs: retained.at(-1)?.elapsedMs ?? null,
        },
      };
    },
  };
};

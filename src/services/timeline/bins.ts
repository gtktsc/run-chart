import type { Sample } from '@model';
import type { TimePoint } from '@services/reporting/types';

import type { Bucket, Point } from './types';

/** Keeps extrema and gap boundaries in fixed time bins, independent of timeline length.
 * @param {number} durationMs - Full observation duration in milliseconds.
 * @param {number} count - Number of fixed time bins.
 * @returns {object} Bounded time bins preserving extrema and gaps.
 */
export const createTimelineBins = (durationMs: number, count: number) => {
  const cpu = new Map<number, Bucket>();
  const rss = new Map<number, Bucket>();
  const gaps = { cpu: 0, rss: 0 };
  let sequence = 0;
  const add = (metric: 'cpu' | 'rss', sample: Sample): void => {
    const value = metric === 'cpu' ? sample.observedCpuPercent : sample.observedRssBytes;
    if (value === null) gaps[metric]++;
    const point: Point = { sequence, elapsedMs: sample.elapsedMs, value, gaps: gaps[metric] };
    const index =
      durationMs === 0
        ? 0
        : Math.min(count - 1, Math.floor((sample.elapsedMs / durationMs) * count));
    const bins = metric === 'cpu' ? cpu : rss;
    let bin = bins.get(index);
    if (!bin) {
      bin = { first: point, last: point };
      bins.set(index, bin);
    }
    bin.last = point;
    if (value === null) {
      bin.firstGap ??= point;
      bin.lastGap = point;
    } else {
      if (!bin.minimum || value < bin.minimum.value!) bin.minimum = point;
      if (!bin.maximum || value > bin.maximum.value!) bin.maximum = point;
    }
  };
  return {
    add: (sample: Sample): void => {
      sequence++;
      add('cpu', sample);
      add('rss', sample);
    },
    points: (metric: 'cpu' | 'rss'): TimePoint[] => {
      const selected = new Map<number, Point>();
      for (const bin of (metric === 'cpu' ? cpu : rss).values()) {
        for (const point of [
          bin.first,
          bin.last,
          bin.minimum,
          bin.maximum,
          bin.firstGap,
          bin.lastGap,
        ])
          if (point) selected.set(point.sequence, point);
      }
      const result: TimePoint[] = [];
      let previous: Point | undefined;
      for (const point of [...selected.values()].sort((a, b) => a.sequence - b.sequence)) {
        if (
          previous &&
          previous.value !== null &&
          point.value !== null &&
          point.gaps > previous.gaps
        )
          result.push([(previous.elapsedMs + point.elapsedMs) / 2000, null]);
        result.push([
          point.elapsedMs / 1000,
          point.value === null ? null : metric === 'rss' ? point.value / 1024 ** 2 : point.value,
        ]);
        previous = point;
      }
      return result;
    },
    compact: (metric: 'cpu' | 'rss'): (number | null)[] => {
      const bins = metric === 'cpu' ? cpu : rss;
      return Array.from({ length: count }, (_, index) => {
        const bin = bins.get(index);
        return bin?.firstGap || !bin?.maximum ? null : bin.maximum.value;
      });
    },
  };
};

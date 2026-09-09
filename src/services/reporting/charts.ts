import { plot } from 'simple-ascii-chart';

import type { RunResult } from '@model';

import type { TimeBucket, TimePoint } from './types';

const bucketIndex = (time: number, start: number, span: number, count: number): number =>
  span === 0 ? 0 : Math.min(count - 1, Math.floor(((time - start) / span) * count));

/**
 * Keeps time-binned extrema and boundaries, inserting a null wherever omitted data had a gap.
 * @param {readonly TimePoint[]} points Time-ordered values with gaps preserved.
 * @param {number} count Requested number of time bins.
 * @returns {TimePoint[]} Time bins retaining local extrema and gaps.
 */
export const minMaxTimeBins = (points: readonly TimePoint[], count: number): TimePoint[] => {
  if (points.length <= count || points.length < 2) return points.map(([x, y]) => [x, y]);
  const start = points[0]![0];
  const span = points.at(-1)![0] - start;
  const buckets = new Map<number, TimeBucket>();
  const gaps: number[] = [];
  for (let index = 0; index < points.length; index++) {
    const [time, value] = points[index]!;
    if (value === null) {
      gaps.push(index);
      continue;
    }
    const key = bucketIndex(time, start, span, count);
    const bucket = buckets.get(key);
    if (!bucket) buckets.set(key, { first: index, last: index, minimum: index, maximum: index });
    else {
      bucket.last = index;
      if (value < points[bucket.minimum]![1]!) bucket.minimum = index;
      if (value > points[bucket.maximum]![1]!) bucket.maximum = index;
    }
  }
  const selected = new Set([0, points.length - 1]);
  for (const bucket of buckets.values()) {
    for (const index of [bucket.first, bucket.minimum, bucket.maximum, bucket.last])
      selected.add(index);
  }
  const indices = [...selected].sort((left, right) => left - right);
  const result: TimePoint[] = [];
  let gapIndex = 0;
  let previous = -1;
  for (const index of indices) {
    while (gapIndex < gaps.length && gaps[gapIndex]! <= previous) gapIndex++;
    if (gapIndex < gaps.length && gaps[gapIndex]! < index) result.push(points[gaps[gapIndex]!]!);
    result.push(points[index]!);
    previous = index;
  }
  return result;
};

/**
 * Uses equal time windows; empty windows or windows containing missing measurements remain gaps.
 * @param {readonly TimePoint[]} points Time-ordered values with gaps preserved.
 * @param {number} count Requested number of time bins.
 * @returns {(number | null)[]} Peak values for occupied bins and null for gaps.
 */
export const sparklineTimeBins = (
  points: readonly TimePoint[],
  count: number,
): (number | null)[] => {
  if (points.length === 0) return [];
  const length = Math.max(1, Math.min(Math.floor(count), points.length));
  const start = points[0]![0];
  const span = points.at(-1)![0] - start;
  const values: (number | null)[] = Array.from({ length }, () => null);
  const gaps = new Set<number>();
  for (const [time, value] of points) {
    const index = bucketIndex(time, start, span, length);
    if (value === null) gaps.add(index);
    else values[index] = Math.max(values[index] ?? value, value);
  }
  for (const index of gaps) values[index] = null;
  return values;
};

/**
 * Renders one metric against numeric seconds using the external chart library.
 * @param {Pick<RunResult, 'samples' | 'durationMs'>} result Capture evidence to validate or render.
 * @param {'cpu' | 'rss'} metric CPU or RSS measurement to render.
 * @param {number} width Available terminal columns.
 * @param {boolean} color Whether ANSI colors are enabled.
 * @returns {string} Rendered chart for the selected metric.
 */
export const renderMetricChart = (
  result: Pick<RunResult, 'samples' | 'durationMs'>,
  metric: 'cpu' | 'rss',
  width: number,
  color: boolean,
): string => {
  const points: TimePoint[] = result.samples.map((entry) => [
    entry.elapsedMs / 1000,
    metric === 'cpu'
      ? entry.observedCpuPercent
      : entry.observedRssBytes === null
        ? null
        : entry.observedRssBytes / 1024 ** 2,
  ]);
  return renderMetricPoints(points, metric, width, color, result.durationMs);
};

/**
 * Renders independently collected chart points without changing result history or summary.
 * @param {readonly TimePoint[]} points Time-ordered values with gaps preserved.
 * @param {'cpu' | 'rss'} metric CPU or RSS measurement to render.
 * @param {number} width Available terminal columns.
 * @param {boolean} color Whether ANSI colors are enabled.
 * @param {number} durationMs Total capture duration in milliseconds.
 * @returns {string} Rendered chart for the supplied timeline.
 */
export const renderMetricPoints = (
  points: readonly TimePoint[],
  metric: 'cpu' | 'rss',
  width: number,
  color: boolean,
  durationMs: number,
): string => {
  if (!points.some((point) => point[1] !== null)) return 'No retained measurements';
  const maximum = points.reduce((value, point) => Math.max(value, point[1] ?? 0), 0);
  const from = points[0]![0];
  const to = points.at(-1)![0];
  const end = to > from ? to : Math.max(durationMs / 1000, from + 0.001);
  const formatTick = (value: number): string => {
    if (Math.abs(value) >= 1_000_000) return value.toExponential(2);
    if (value !== 0 && Math.abs(value) < 0.01) return value.toPrecision(2);
    return String(Number(value.toFixed(2)));
  };
  return plot(minMaxTimeBins(points, Math.max(2, width - 12)), {
    width: Math.max(12, width - 12),
    height: 7,
    interpolation: 'linear',
    showTickLabel: true,
    xAxis: {
      scale: 'linear',
      domain: [from, end],
      ticks: [...new Set([from, from + (end - from) / 2, end])],
      label: 'Elapsed (s)',
      labelCollision: 'hide',
      formatter: formatTick,
    },
    yAxis: {
      domain: [0, maximum || 1],
      ticks: [...new Set([0, (maximum || 1) / 2, maximum || 1])],
      formatter: formatTick,
    },
    ...(color
      ? { color: metric === 'cpu' ? ('ansiCyan' as const) : ('ansiMagenta' as const) }
      : {}),
  }).trimEnd();
};

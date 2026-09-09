import type { ComparisonMetric } from '@model/comparison';
import { observedCpuMs } from '@services/reporting/summary';

import type { ComparedMeasurements, MetricDefinition, Reading } from './types';

const rssCoverage = (result: ComparedMeasurements): number | null =>
  result.summary.rssAverage === undefined || result.durationMs === 0
    ? null
    : result.summary.rssAverage.coveredMs / result.durationMs;
const cpuReading = (result: ComparedMeasurements, value: number | null): Reading => ({
  value,
  quality: result.measurement.cpuQuality,
  coverage: result.summary.cpuCoverageRatio,
});

/** Shared numeric definitions keep text, structured exports and checks consistent. */
export const COMPARISON_METRICS: readonly MetricDefinition[] = [
  {
    id: 'durationMs',
    label: 'Duration (s)',
    unit: 'ms',
    scale: 1000,
    precision: 3,
    read: (result) => ({ value: result.durationMs, quality: 'complete', coverage: 1 }),
  },
  {
    id: 'observedCpuMs',
    label: 'Observed CPU time (s)',
    unit: 'ms',
    scale: 1000,
    precision: 3,
    read: (result) => cpuReading(result, observedCpuMs(result)),
  },
  {
    id: 'averageCpuPercent',
    label: 'Average CPU (%)',
    unit: 'percent',
    scale: 1,
    precision: 1,
    read: (result) => cpuReading(result, result.summary.averageCpuPercent),
  },
  {
    id: 'maxCpuPercent',
    label: 'Max CPU (%)',
    unit: 'percent',
    scale: 1,
    precision: 1,
    read: (result) => cpuReading(result, result.summary.maxCpuPercent),
  },
  {
    id: 'averageRssBytes',
    label: 'Average sum RSS (MiB)',
    unit: 'bytes',
    scale: 1024 ** 2,
    precision: 3,
    read: (result) => ({
      value: result.summary.rssAverage?.bytes ?? null,
      quality: result.summary.rssAverage?.quality ?? 'unavailable',
      coverage: rssCoverage(result),
    }),
  },
  {
    id: 'maxObservedRssBytes',
    label: 'Max sum RSS (MiB)',
    unit: 'bytes',
    scale: 1024 ** 2,
    precision: 3,
    read: (result) => ({
      value: result.summary.maxObservedRssBytes,
      quality: result.measurement.rssQuality,
      coverage: rssCoverage(result),
    }),
  },
  {
    id: 'maxProcesses',
    label: 'Max processes',
    unit: 'count',
    scale: 1,
    precision: 0,
    read: (result) => ({
      value: result.summary.maxObservedProcessCount,
      quality: result.measurement.rssQuality,
      coverage: rssCoverage(result),
    }),
  },
];

const finite = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) ? value : null;

/**
 * Compare raw values without rounding or inventing measurements for nulls.
 * @param {ComparedMeasurements} baseline Reference capture.
 * @param {ComparedMeasurements} candidate Capture compared with the reference.
 * @returns {ComparisonMetric[]} Raw numeric differences with quality and coverage.
 */
export const comparisonMetrics = (
  baseline: ComparedMeasurements,
  candidate: ComparedMeasurements,
): ComparisonMetric[] =>
  COMPARISON_METRICS.map(({ id, unit, read }) => {
    const before = read(baseline);
    const after = read(candidate);
    const left = finite(before.value);
    const right = finite(after.value);
    const delta = left === null || right === null ? null : finite(right - left);
    return {
      id,
      unit,
      baseline: left,
      candidate: right,
      delta,
      changePercent:
        delta === null || left === null || left === 0 ? null : finite((delta / left) * 100),
      baselineQuality: before.quality,
      candidateQuality: after.quality,
      baselineCoverageRatio: before.coverage,
      candidateCoverageRatio: after.coverage,
    };
  });

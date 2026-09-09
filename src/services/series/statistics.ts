import type { SeriesAttempt, SeriesMetricStatistics, SeriesResult } from '@model/series';
import { successfulTermination } from '@services/command/status';

/** Series aggregates use complete measurements covering at least 90% of each run. */
export const SERIES_MIN_COVERAGE = 0.9 as const;

const eligible = (attempt: SeriesAttempt, metric: keyof SeriesResult['statistics']): boolean => {
  if (!successfulTermination(attempt.termination) || attempt[metric] === null) return false;
  if (metric === 'durationMs') return true;
  if (metric === 'observedCpuMs')
    return attempt.cpuQuality === 'complete' && attempt.cpuCoverageRatio >= SERIES_MIN_COVERAGE;
  return (
    attempt.rssQuality === 'complete' &&
    attempt.rssCoverageRatio !== null &&
    attempt.rssCoverageRatio >= SERIES_MIN_COVERAGE
  );
};

/**
 * Recompute descriptive medians from measured attempts; warmups never enter a distribution.
 * @param {readonly SeriesAttempt[]} attempts Completed warmup and measured attempts.
 * @returns {SeriesResult['statistics']} Statistics from eligible measured attempts.
 */
export const seriesStatistics = (
  attempts: readonly SeriesAttempt[],
): SeriesResult['statistics'] => {
  const measured = attempts.filter(({ phase }) => phase === 'measured');
  const statistic = (metric: keyof SeriesResult['statistics']): SeriesMetricStatistics => {
    const values = measured
      .filter((attempt) => eligible(attempt, metric))
      .map((attempt) => attempt[metric]!)
      .sort((left, right) => left - right);
    const middle = Math.floor(values.length / 2);
    const median =
      values.length === 0
        ? null
        : values.length % 2
          ? values[middle]!
          : values[middle - 1]! / 2 + values[middle]! / 2;
    return {
      unit: metric === 'maxObservedRssBytes' ? 'bytes' : 'ms',
      count: values.length,
      excluded: measured.length - values.length,
      min: values[0] ?? null,
      median,
      max: values.at(-1) ?? null,
    };
  };
  return {
    durationMs: statistic('durationMs'),
    observedCpuMs: statistic('observedCpuMs'),
    maxObservedRssBytes: statistic('maxObservedRssBytes'),
  };
};

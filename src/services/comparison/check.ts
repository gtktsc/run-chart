import type {
  CheckedMetric,
  ComparisonCheck,
  ComparisonCheckReason,
  ComparisonMetric,
  ComparisonMetricCheck,
  ComparisonResult,
  RegressionThreshold,
} from '@model/comparison';

import type { ComparisonCheckOptions } from './types';

const globalReasons = (result: ComparisonResult): ComparisonCheckReason[] => {
  const reasons: ComparisonCheckReason[] = [];
  const mismatches = result.compatibility.mismatches.filter(({ affectsCheck }) => affectsCheck);
  if (mismatches.length)
    reasons.push({
      code: 'incompatible-results',
      message: `Results differ in ${mismatches.map(({ label }) => label).join(', ')}.`,
    });
  for (const side of ['baseline', 'candidate'] as const) {
    const context = result[side];
    if ('observation' in context) {
      if (context.observation.reason !== 'duration-elapsed')
        reasons.push({
          code: 'unsuccessful-observation',
          message: `${side} did not complete the requested observation window.`,
        });
      continue;
    }
    const end = context.termination;
    if (end.exitCode !== 0 || end.signal !== null || end.interrupted || end.timedOut)
      reasons.push({
        code: 'unsuccessful-run',
        message: `${side} did not finish with an uninterrupted exit 0.`,
      });
  }
  return reasons;
};

const metricReasons = (metric: ComparisonMetric, minCoverage: number): ComparisonCheckReason[] => {
  const reasons: ComparisonCheckReason[] = [];
  for (const side of ['baseline', 'candidate'] as const) {
    if (metric[side] === null)
      reasons.push({ code: 'unavailable-metric', message: `${side} ${metric.id} is unavailable.` });
    if (metric[`${side}Quality`] !== 'complete')
      reasons.push({
        code: 'incomplete-quality',
        message: `${side} ${metric.id} quality is ${metric[`${side}Quality`]}.`,
      });
    const coverage = metric[`${side}CoverageRatio`];
    if (coverage === null || coverage < minCoverage)
      reasons.push({
        code: 'insufficient-coverage',
        message: `${side} ${metric.id} coverage is ${coverage === null ? 'unavailable' : `${(coverage * 100).toFixed(1)}%`}; required ${(minCoverage * 100).toFixed(1)}%.`,
      });
  }
  return reasons;
};

const checkMetric = (
  result: ComparisonResult,
  id: CheckedMetric,
  threshold: RegressionThreshold,
  options: ComparisonCheckOptions,
  common: readonly ComparisonCheckReason[],
): ComparisonMetricCheck => {
  const metric = result.metrics.find((entry) => entry.id === id)!;
  const reasons = [...common, ...metricReasons(metric, options.minCoverage)];
  if (
    id === 'durationMs' &&
    ('observation' in result.baseline || 'observation' in result.candidate)
  )
    reasons.push({
      code: 'observation-duration',
      message: 'Observation duration measures the collection window, not workload completion time.',
    });
  if (
    threshold.percent !== undefined &&
    metric.changePercent === null &&
    threshold.absolute === undefined
  )
    reasons.push({
      code: 'percentage-unavailable',
      message: `${id} percentage change is unavailable; provide an absolute threshold to evaluate this metric.`,
    });
  if (reasons.length || metric.delta === null)
    return { metric: id, threshold, status: 'inconclusive', reasons };
  const absoluteExceeded = threshold.absolute === undefined || metric.delta > threshold.absolute;
  const percentageExceeded =
    threshold.percent === undefined ||
    metric.changePercent === null ||
    metric.changePercent > threshold.percent;
  return {
    metric: id,
    threshold,
    status: absoluteExceeded && percentageExceeded ? 'regression' : 'pass',
    reasons: [],
  };
};

/**
 * Check selected metrics conservatively; unknown requested evidence prevents a combined pass.
 * @param {ComparisonResult} result Capture evidence to validate or render.
 * @param {ComparisonCheckOptions} options Validated regression thresholds and minimum coverage.
 * @returns {ComparisonCheck} Conservative regression-check outcome.
 */
export const evaluateComparison = (
  result: ComparisonResult,
  options: ComparisonCheckOptions,
): ComparisonCheck => {
  if (!options.check)
    return { status: 'disabled', exitCode: 0, minCoverage: options.minCoverage, metrics: [] };
  const common = globalReasons(result);
  const metrics = (Object.keys(options.thresholds) as CheckedMetric[]).map((id) =>
    checkMetric(result, id, options.thresholds[id]!, options, common),
  );
  const status = metrics.some((metric) => metric.status === 'inconclusive')
    ? 'inconclusive'
    : metrics.some((metric) => metric.status === 'regression')
      ? 'regression'
      : 'pass';
  return {
    status,
    exitCode: status === 'inconclusive' ? 4 : status === 'regression' ? 3 : 0,
    minCoverage: options.minCoverage,
    metrics,
  };
};

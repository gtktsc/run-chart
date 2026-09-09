import { ERROR_CODES } from '@constants';
import type { CheckedMetric, ComparisonOptions, RegressionThreshold } from '@model/comparison';
import { RunChartError } from '@services/errors';

const invalid = (path: string, message: string): never => {
  throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, message, { path });
};

const object = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(path, `${path} must be an object.`);
  return value as Record<string, unknown>;
};

const knownKeys = (input: Record<string, unknown>, keys: readonly string[], path: string): void => {
  if (Object.keys(input).some((key) => !keys.includes(key)))
    invalid(path, `${path} contains an unknown option.`);
};

const limit = (value: unknown, path: string, integer = false): number | undefined => {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER ||
    (integer && !Number.isSafeInteger(value))
  )
    invalid(
      path,
      `${path} must be a nonnegative ${integer ? 'safe integer' : 'finite number no greater than Number.MAX_SAFE_INTEGER'}.`,
    );
  return value as number;
};

const normalizeThresholds = (
  value: unknown,
): Partial<Record<CheckedMetric, RegressionThreshold>> => {
  const thresholds: Partial<Record<CheckedMetric, RegressionThreshold>> = {};
  if (value !== undefined) {
    const values = object(value, 'thresholds');
    const metrics = ['durationMs', 'observedCpuMs', 'maxObservedRssBytes'] as const;
    knownKeys(values, metrics, 'thresholds');
    for (const metric of metrics) {
      if (values[metric] === undefined) continue;
      const path = `thresholds.${metric}`;
      const threshold = object(values[metric], path);
      knownKeys(threshold, ['absolute', 'percent'], path);
      const absolute = limit(
        threshold.absolute,
        `${path}.absolute`,
        metric === 'maxObservedRssBytes',
      );
      const percent = limit(threshold.percent, `${path}.percent`);
      if (absolute === undefined && percent === undefined)
        invalid(path, `${path} requires an absolute or percentage limit.`);
      thresholds[metric] = {
        ...(absolute === undefined ? {} : { absolute }),
        ...(percent === undefined ? {} : { percent }),
      };
    }
  }
  return thresholds;
};

/**
 * Normalize explicit budgets once at the API or CLI input boundary.
 * @param {ComparisonOptions} options Regression checks, metric thresholds and coverage policy.
 * @returns {{ check: boolean; minCoverage: number; thresholds: Partial<Record<CheckedMetric, Readonly<{ absolute?: number; percent?: number; }>>>; }} Validated thresholds and coverage policy.
 */
export const normalizeComparisonOptions = (options: ComparisonOptions = {}) => {
  const input = object(options, 'comparison options');
  knownKeys(input, ['check', 'minCoverage', 'thresholds'], 'comparison options');
  if (input.check !== undefined && typeof input.check !== 'boolean')
    invalid('check', 'check must be boolean.');
  const check = input.check === true;
  const minCoverage =
    input.minCoverage === undefined ? 0.9 : limit(input.minCoverage, 'minCoverage')!;
  if (minCoverage > 1) invalid('minCoverage', 'minCoverage must be between 0 and 1.');
  const thresholds = normalizeThresholds(input.thresholds);
  const hasThresholds = Object.keys(thresholds).length > 0;
  if (check && !hasThresholds)
    invalid('thresholds', 'check requires at least one regression threshold.');
  if (!check && (hasThresholds || input.minCoverage !== undefined))
    invalid('check', 'Regression thresholds and minCoverage require check.');
  return { check, minCoverage, thresholds };
};

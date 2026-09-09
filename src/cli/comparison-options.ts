import { ERROR_CODES } from '@constants';
import type {
  CheckedMetric,
  ComparisonFormat,
  ComparisonOptions,
  RegressionThreshold,
} from '@model/comparison';
import { normalizeComparisonOptions } from '@services/comparison/options';
import { RunChartError } from '@services/errors';

/** Command-specific options consumed by parseArgs before any saved files are read.
 */
export const comparisonCliOptions = {
  format: { type: 'string' },
  check: { type: 'boolean' },
  'max-duration-increase-ms': { type: 'string' },
  'max-duration-increase-percent': { type: 'string' },
  'max-cpu-increase-ms': { type: 'string' },
  'max-cpu-increase-percent': { type: 'string' },
  'max-rss-increase-bytes': { type: 'string' },
  'max-rss-increase-percent': { type: 'string' },
  'min-coverage': { type: 'string' },
} as const;

const numeric = (
  values: Record<string, string | boolean | undefined>,
  key: string,
): number | undefined => {
  const value = values[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      `--${key} requires a nonnegative decimal number.`,
    );
  return Number(value);
};

/** Translate CLI names into the same validated budgets accepted by compareResults.
 * @param {Record<string, string | boolean | undefined>} values - Parsed comparison flags before threshold validation.
 * @returns {{ format: ComparisonFormat; comparisonOptions: ComparisonOptions }} Validated artifact or requested file contents.
 */
export const parseComparisonOptions = (
  values: Record<string, string | boolean | undefined>,
): { format: ComparisonFormat; comparisonOptions: ComparisonOptions } => {
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json' && format !== 'markdown')
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Comparison format must be text, json or markdown.',
    );
  const thresholds: Partial<Record<CheckedMetric, RegressionThreshold>> = {};
  for (const [metric, absoluteName, percentName] of [
    ['durationMs', 'max-duration-increase-ms', 'max-duration-increase-percent'],
    ['observedCpuMs', 'max-cpu-increase-ms', 'max-cpu-increase-percent'],
    ['maxObservedRssBytes', 'max-rss-increase-bytes', 'max-rss-increase-percent'],
  ] as const) {
    const absolute = numeric(values, absoluteName);
    const percent = numeric(values, percentName);
    if (absolute !== undefined || percent !== undefined)
      thresholds[metric] = {
        ...(absolute === undefined ? {} : { absolute }),
        ...(percent === undefined ? {} : { percent }),
      };
  }
  const minCoverage = numeric(values, 'min-coverage');
  const comparisonOptions: ComparisonOptions = {
    ...(values.check === undefined ? {} : { check: values.check as boolean }),
    ...(minCoverage === undefined ? {} : { minCoverage }),
    ...(Object.keys(thresholds).length ? { thresholds } : {}),
  };
  normalizeComparisonOptions(comparisonOptions);
  return { format, comparisonOptions };
};

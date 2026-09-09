import { ERROR_CODES } from '@constants';
import type { MetricQuality } from '@model';
import { RunChartError } from '@services/errors';

/**
 * Reject a saved-result field with a precise validation path.
 * @param {string} path Field path used in validation errors.
 * @param {string} requirement Field requirement appended to the error message.
 */
export const invalid = (path: string, requirement: string): never => {
  throw new RunChartError(ERROR_CODES.INVALID_RESULT, `${path} ${requirement}`, { path });
};

/**
 * Require a non-null object without accepting arrays.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @returns {Record<string, unknown>} Validated object fields.
 */
export const record = (value: unknown, path: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return invalid(path, 'must be an object');
  return value as Record<string, unknown>;
};

/**
 * Require a finite nonnegative number within the supplied bound.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @param {number} max Inclusive maximum value.
 * @returns {number} Validated numeric value.
 */
export const number = (value: unknown, path: string, max = Number.MAX_SAFE_INTEGER): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max)
    return invalid(path, `must be a finite number between 0 and ${max}`);
  return value;
};

/**
 * Require a safe integer within inclusive bounds.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @param {number} min Inclusive minimum value.
 * @param {number} max Inclusive maximum value.
 * @returns {number} Validated safe integer.
 */
export const integer = (
  value: unknown,
  path: string,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number => {
  const parsed = number(value, path, max);
  if (!Number.isSafeInteger(parsed) || parsed < min)
    return invalid(path, `must be an integer between ${min} and ${max}`);
  return parsed;
};

/**
 * Preserve missing measurements while validating available numbers.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @param {boolean} integral Whether non-null values must be safe integers.
 * @returns {number | null} Validated measurement, or null when unavailable.
 */
export const nullableNumber = (value: unknown, path: string, integral = false): number | null =>
  value === null ? null : integral ? integer(value, path) : number(value, path);

/**
 * Require nonempty text within the supplied length limit.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @param {number} max Maximum text length.
 * @returns {string} Validated text.
 */
export const text = (value: unknown, path: string, max = 256): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    return invalid(path, `must be a nonempty string of at most ${max} characters`);
  return value;
};

/**
 * Require an explicit boolean without coercion.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @returns {boolean} Validated boolean.
 */
export const boolean = (value: unknown, path: string): boolean => {
  if (typeof value !== 'boolean') return invalid(path, 'must be boolean');
  return value;
};

/**
 * Require a supported measurement-quality label.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @returns {MetricQuality} Validated quality label.
 */
export const quality = (value: unknown, path: string): MetricQuality => {
  if (value !== 'complete' && value !== 'partial' && value !== 'unavailable')
    return invalid(path, 'must be complete, partial or unavailable');
  return value;
};

/**
 * Compare accumulated measurements with relative rounding tolerance.
 * @param {number} left First value to compare.
 * @param {number} right Second value to compare.
 * @returns {boolean} Whether values agree within rounding tolerance.
 */
export const near = (left: number, right: number): boolean =>
  Math.abs(left - right) <= Math.max(1, left, right) * 1e-9;

/**
 * Compare timestamps with a narrow floating-point tolerance.
 * @param {number} left First value to compare.
 * @param {number} right Second value to compare.
 * @returns {boolean} Whether timestamps agree within rounding tolerance.
 */
export const nearTime = (left: number, right: number): boolean =>
  Math.abs(left - right) <= Math.max(1, left, right) * Number.EPSILON * 8;

/**
 * Check inferred bounds without rejecting accumulated floating-point rounding.
 * @param {number} value Value to validate.
 * @param {number} minimum Smallest value allowed by retained evidence.
 * @param {number} maximum Largest value allowed by retained evidence.
 * @param {string} path Field path used in validation errors.
 */
export const verifyBounds = (
  value: number,
  minimum: number,
  maximum: number,
  path: string,
): void => {
  if (value < minimum && !near(value, minimum))
    invalid(path, 'is smaller than possible from the retained history');
  if (value > maximum && !near(value, maximum))
    invalid(path, 'is larger than possible from the retained history and whole-run maximum');
};

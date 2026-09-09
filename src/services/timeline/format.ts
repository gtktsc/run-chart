import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { RunChartError } from '@services/errors';

/** Required first record identifying the timeline format and schema.
 */
export const TIMELINE_HEADER = {
  type: 'header',
  format: 'run-chart-timeline',
  schemaVersion: 1,
} as const;
/** Maximum encoded timeline sample size in bytes.
 */
export const MAX_SAMPLE_BYTES = 1024 * 1024;
/** Maximum encoded timeline footer size including its wrapper.
 */
export const MAX_RECORD_BYTES = MAX_JSON_BYTES + 256;

/** Read a string error code without assuming the error shape.
 * @param {unknown} error - Failure whose code is inspected.
 * @returns {string | undefined} String error code when present.
 */
export const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

/** Preserve domain errors and classify filesystem failures with their path.
 * @param {string} path - Filesystem path for the artifact.
 * @param {unknown} cause - Original failure to classify.
 * @returns {RunChartError} Stable domain error with filesystem context.
 */
export const timelineError = (path: string, cause: unknown): RunChartError => {
  if (cause instanceof RunChartError) return cause;
  return new RunChartError(
    errorCode(cause) === 'EEXIST' ? ERROR_CODES.FILE_EXISTS : ERROR_CODES.IO,
    errorCode(cause) === 'EEXIST'
      ? 'Timeline destination or partial file already exists'
      : 'Cannot access timeline file',
    { path, cause },
  );
};

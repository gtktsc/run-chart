import type { ERROR_CODES } from '@constants';

/** An actionable failure with a stable code and optional public field path.
 */
export class RunChartError extends Error {
  readonly code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
  readonly path?: string;

  /** Create a failure with a stable code, message, and optional path or cause.
   * @param {RunChartError['code']} code - Stable failure category.
   * @param {string} message - Actionable failure description.
   * @param {{ path?: string; cause?: unknown }} [options] - Options controlling the operation.
   */
  constructor(
    code: RunChartError['code'],
    message: string,
    options?: { path?: string; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'RunChartError';
    this.code = code;
    this.path = options?.path;
  }
}

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { RunResult } from '@model';
import { RunChartError } from '@services/errors';
import { validateResult } from '@services/validation/result';

/** Serializes only validated public fields, excluding unknown execution details and hooks.
 * @param {RunResult} result - Validated measurement or saved artifact.
 * @returns {string} Validated portable JSON text.
 */
export const serializeResult = (result: RunResult): string => {
  const json = `${JSON.stringify(validateResult(result), null, 2)}\n`;
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Result JSON exceeds 64 MiB');
  return json;
};

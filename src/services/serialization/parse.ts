import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { RunResult } from '@model';
import { RunChartError } from '@services/errors';
import { validateResult } from '@services/validation/result';

/** Parses bounded JSON as unknown data before validating the portable schema.
 * @param {string} json - Serialized artifact text to parse.
 * @returns {RunResult} Validated artifact or requested file contents.
 */
export const parseResult = (json: string): RunResult => {
  if (typeof json !== 'string')
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Result JSON must be a string');
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Result JSON exceeds 64 MiB');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Result file is not valid JSON', { cause });
  }
  return validateResult(parsed);
};

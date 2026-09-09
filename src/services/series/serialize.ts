import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { SeriesResult } from '@model/series';
import { RunChartError } from '@services/errors';

import { validateSeries } from './validate';

/**
 * Serialize only validated series metadata, never full samples or unknown execution fields.
 * @param {SeriesResult} result Capture evidence to validate or render.
 * @returns {string} Validated JSON manifest.
 */
export const serializeSeries = (result: SeriesResult): string => {
  const json = `${JSON.stringify(validateSeries(result), null, 2)}\n`;
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Series JSON exceeds 64 MiB');
  return json;
};

/**
 * Parse bounded untrusted series metadata without opening or executing referenced filenames.
 * @param {string} json Serialized series manifest.
 * @returns {SeriesResult} Validated series manifest.
 */
export const parseSeries = (json: string): SeriesResult => {
  if (typeof json !== 'string')
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Series JSON must be a string');
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Series JSON exceeds 64 MiB');
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Series file is not valid JSON', { cause });
  }
  return validateSeries(input);
};

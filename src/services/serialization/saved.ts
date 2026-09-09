import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import type { ObservationResult } from '@model/observation';
import type { SeriesResult } from '@model/series';
import { RunChartError } from '@services/errors';
import { validateSeries } from '@services/series/validate';
import { validateResult } from '@services/validation/result';

import { readJsonFileText } from './files';
import { validateObservationResult } from './observation';

/** Validate inert saved measurements by their explicit kind, preserving schema-one run files.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<RunResult | ObservationResult | SeriesResult>} Validated artifact or requested file contents.
 */
export const readSavedArtifact = async (
  path: string,
): Promise<RunResult | ObservationResult | SeriesResult> => {
  const json = await readJsonFileText(path);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Result file is not valid JSON', {
      path,
      cause,
    });
  }
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'observation')
    return validateObservationResult(value);
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'series')
    return validateSeries(value);
  return validateResult(value);
};

/** Series are aggregate metadata; comparison requires individual measurements.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<RunResult | ObservationResult>} Validated artifact or requested file contents.
 */
export const readSavedMeasurement = async (
  path: string,
): Promise<RunResult | ObservationResult> => {
  const result = await readSavedArtifact(path);
  if (isSeriesResult(result))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Series comparisons are not supported; compare individual run-0001.json files instead.',
    );
  return result;
};

/** Distinguish inert series manifests from sampled results.
 * @param {RunResult | ObservationResult | SeriesResult} result - Validated measurement or saved artifact.
 * @returns {result is SeriesResult} Whether the artifact matches the requested kind.
 */
export const isSeriesResult = (
  result: RunResult | ObservationResult | SeriesResult,
): result is SeriesResult => 'kind' in result && result.kind === 'series';

/** Distinguish observation stops from owned-command termination.
 * @param {RunResult | ObservationResult} result - Validated measurement or saved artifact.
 * @returns {result is ObservationResult} Whether the artifact matches the requested kind.
 */
export const isObservationResult = (
  result: RunResult | ObservationResult,
): result is ObservationResult => 'kind' in result && result.kind === 'observation';

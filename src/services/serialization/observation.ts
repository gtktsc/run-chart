import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { ObservationResult, ObservationStopReason } from '@model/observation';
import { RunChartError } from '@services/errors';
import { validateResultMeasurements } from '@services/validation/result';
import { integer, invalid, nearTime, record, text } from '@services/validation/result-values';

const reasons: readonly ObservationStopReason[] = [
  'duration-elapsed',
  'requested-stop',
  'target-exited',
  'identity-changed',
  'target-unavailable',
];

const verifyTargetRows = (
  measurements: ReturnType<typeof validateResultMeasurements>,
  pid: number,
  processId: string | null,
): void => {
  for (const sample of measurements.samples) {
    for (const row of [...(sample.processes?.cpu ?? []), ...(sample.processes?.rss ?? [])])
      if (row.pid === pid && row.processId !== processId)
        invalid('target.processId', 'must match retained target identity evidence');
  }
};

const verifyObservationEvidence = (
  measurements: ReturnType<typeof validateResultMeasurements>,
  pid: number,
  processId: string | null,
  reason: ObservationStopReason,
  requestedDurationMs: number,
): void => {
  if (reason === 'target-unavailable' && processId !== null)
    invalid('observation.reason', 'target-unavailable requires no initial identity');
  if (
    processId === null &&
    (measurements.summary.maxObservedProcessCount !== 0 ||
      measurements.summary.maxCpuPercent !== null ||
      measurements.summary.maxObservedRssBytes !== null)
  )
    invalid('target.processId', 'is required when target resources were observed');
  if (
    reason === 'duration-elapsed' &&
    measurements.durationMs < requestedDurationMs &&
    !nearTime(measurements.durationMs, requestedDurationMs)
  )
    invalid('observation.requestedDurationMs', 'cannot exceed the completed observation duration');
  verifyTargetRows(measurements, pid, processId);
};

/** Validate observation metadata without inventing or accepting a target exit code.
 * @param {unknown} value - Untrusted input to validate.
 * @returns {ObservationResult} Validated artifact or requested file contents.
 */
export const validateObservationResult = (value: unknown): ObservationResult => {
  const input = record(value, 'observationResult');
  if (input.kind !== 'observation') invalid('kind', 'must be observation');
  if (input.termination !== undefined) invalid('termination', 'is not recorded for an observation');
  const target = record(input.target, 'target');
  const pid = integer(target.pid, 'target.pid', 1, 2147483647);
  const processId =
    target.processId === null ? null : text(target.processId, 'target.processId', 64);
  if (processId !== null && !/^[a-f0-9]{64}$/.test(processId))
    invalid('target.processId', 'must be a SHA-256 process identity');
  const observation = record(input.observation, 'observation');
  const reason = text(observation.reason, 'observation.reason', 32) as ObservationStopReason;
  const requestedDurationMs = integer(
    observation.requestedDurationMs,
    'observation.requestedDurationMs',
    1,
    2147483647,
  );
  if (!reasons.includes(reason)) invalid('observation.reason', 'is not a supported stop reason');
  if ((reason === 'target-exited' || reason === 'identity-changed') && processId === null)
    invalid('target.processId', 'is required after observing the original target identity');
  const measurements = validateResultMeasurements(input);
  verifyObservationEvidence(measurements, pid, processId, reason, requestedDurationMs);
  return {
    kind: 'observation',
    ...measurements,
    target: { pid, processId },
    observation: { reason, requestedDurationMs },
  };
};

/** Serialize only validated public observation fields within the portable JSON limit.
 * @param {ObservationResult} result - Validated measurement or saved artifact.
 * @returns {string} Validated portable JSON text.
 */
export const serializeObservationResult = (result: ObservationResult): string => {
  const json = `${JSON.stringify(validateObservationResult(result), null, 2)}\n`;
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Observation JSON exceeds 64 MiB');
  return json;
};

/** Parse bounded JSON as a non-owning observation artifact.
 * @param {string} json - Serialized artifact text to parse.
 * @returns {ObservationResult} Validated artifact or requested file contents.
 */
export const parseObservationResult = (json: string): ObservationResult => {
  if (typeof json !== 'string')
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Observation JSON must be a string');
  if (Buffer.byteLength(json, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Observation JSON exceeds 64 MiB');
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Observation file is not valid JSON', {
      cause,
    });
  }
  return validateObservationResult(input);
};

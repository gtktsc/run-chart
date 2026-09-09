import type { RunResult } from '@model';

import { boolean, integer, invalid, record, text } from './result-values';

const verifyTermination = (result: RunResult['termination']): void => {
  if ((result.exitCode === null) === (result.signal === null))
    invalid('termination', 'must contain exactly one exit code or signal');
  if (result.signal !== null && !/^SIG[A-Z0-9]+$/.test(result.signal))
    invalid('termination.signal', 'must be a signal name');
  if (
    result.interrupted !== (result.requestedSignal !== null) ||
    (result.escalated && !result.interrupted)
  )
    invalid('termination', 'has inconsistent interruption fields');
  if (result.timedOut && (!result.interrupted || result.requestedSignal !== 'SIGTERM'))
    invalid('termination.timedOut', 'requires an interrupted SIGTERM request');
};

/**
 * Validate the same termination contract in individual runs and series manifests.
 * @param {unknown} value Value to validate.
 * @returns {RunResult['termination']} Validated command termination.
 */
export const validateTermination = (value: unknown): RunResult['termination'] => {
  const input = record(value, 'termination');
  const result: RunResult['termination'] = {
    exitCode:
      input.exitCode === null ? null : integer(input.exitCode, 'termination.exitCode', 0, 255),
    signal: input.signal === null ? null : text(input.signal, 'termination.signal', 32),
    interrupted: boolean(input.interrupted, 'termination.interrupted'),
    requestedSignal:
      input.requestedSignal === null ||
      input.requestedSignal === 'SIGINT' ||
      input.requestedSignal === 'SIGTERM'
        ? input.requestedSignal
        : invalid('termination.requestedSignal', 'must be null, SIGINT or SIGTERM'),
    escalated: boolean(input.escalated, 'termination.escalated'),
    ...(input.timedOut === undefined
      ? {}
      : { timedOut: boolean(input.timedOut, 'termination.timedOut') }),
  };
  verifyTermination(result);
  return result;
};

import { ERROR_CODES } from '@constants';
import type { ObservationOptions, ObservationTarget } from '@model/observation';
import { RunChartError } from '@services/errors';
import { createBackend } from '@services/sampling/backends';
import { integerOption, normalizeRunOptions } from '@services/validation/options';

import type { ObservationDependencies } from './types';

/**
 * Validate an existing-process target and resolve its sampling backend.
 *
 * @param {ObservationTarget} target Existing process identifier and requested observation duration.
 * @param {ObservationOptions} options Execution or observation settings.
 * @param {ObservationDependencies} dependencies Injected runtime operations and sample observer.
 * @returns {ObservationContext} Validated target, normalized options, and resolved backend.
 */
export const prepareObservation = (
  target: ObservationTarget,
  options: ObservationOptions,
  dependencies: ObservationDependencies,
) => {
  if (!target || typeof target !== 'object')
    throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'An observation target is required.');
  const pid = integerOption(target.pid, 'target.pid', 1, 2147483647);
  const durationMs = integerOption(target.durationMs, 'target.durationMs', 1, 2147483647);
  if (pid === process.pid)
    throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'The monitor cannot observe itself.', {
      path: 'target.pid',
    });
  const normalized = normalizeRunOptions(options);
  const assertNotAborted = () => {
    if (normalized.signal?.aborted)
      throw new RunChartError(ERROR_CODES.ABORTED, 'Observation aborted before collection start.');
  };
  assertNotAborted();
  const backend = dependencies.backend ?? createBackend();
  return { pid, durationMs, normalized, backend, assertNotAborted };
};

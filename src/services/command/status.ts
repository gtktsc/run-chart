import { constants } from 'node:os';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { RunChartError } from '@services/errors';

/**
 * Share workload status precedence between one execution and explicit series.
 *
 * @param {Pick<RunResult, 'termination'>} result Completed command result containing termination status.
 * @returns {number} CLI status respecting timeout, interruption, and command exit precedence.
 */
export const resultExitCode = (result: Pick<RunResult, 'termination'>): number => {
  const { termination } = result;
  if (termination.timedOut) return 124;
  if (termination.requestedSignal === 'SIGINT') return 130;
  if (termination.requestedSignal === 'SIGTERM') return 143;
  if (termination.exitCode !== null) return termination.exitCode;
  const number = termination.signal
    ? constants.signals[termination.signal as keyof typeof constants.signals]
    : undefined;
  return number === undefined ? 1 : 128 + number;
};

/**
 * Keep option, spawn and ordinary operational failures distinguishable.
 *
 * @param {unknown} cause Original operational or spawn failure.
 * @returns {number} CLI status for the classified failure.
 */
export const errorExitCode = (cause: unknown): number => {
  if (!(cause instanceof RunChartError)) return 1;
  if (cause.code === ERROR_CODES.INVALID_ARGUMENT) return 2;
  if (cause.code === ERROR_CODES.NOT_FOUND) return 127;
  if (cause.code === ERROR_CODES.NOT_EXECUTABLE) return 126;
  return 1;
};

/**
 * Successful samples for aggregate comparisons require an uninterrupted exit zero.
 *
 * @param {RunResult['termination']} termination Recorded command exit and interruption state.
 * @returns {boolean} Whether the command exited zero without interruption or timeout.
 */
export const successfulTermination = (termination: RunResult['termination']): boolean =>
  termination.exitCode === 0 &&
  termination.signal === null &&
  !termination.interrupted &&
  !termination.timedOut;

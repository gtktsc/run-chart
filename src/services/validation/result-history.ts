import { MAX_TRACKED_PROCESSES } from '@constants';
import type { RunResult, Sample } from '@model';

import { sampleCpuBreakdown } from './result-metrics';
import { sampleProcessDetails, verifySampleProcesses } from './result-processes';
import {
  integer,
  invalid,
  nearTime,
  nullableNumber,
  number,
  quality,
  record,
} from './result-values';

const verifySampleAvailability = (result: Sample, path: string): void => {
  if ((result.observedCpuPercent === null) !== (result.cpuQuality === 'unavailable'))
    invalid(`${path}.cpuQuality`, 'must agree with CPU availability');
  if ((result.observedRssBytes === null) !== (result.rssQuality === 'unavailable'))
    invalid(`${path}.rssQuality`, 'must agree with RSS availability');
  if (result.observedCpuPercent !== null && (result.intervalMs === null || result.intervalMs <= 0))
    invalid(`${path}.intervalMs`, 'must be positive when CPU is available');
  if (
    result.cpuBreakdown?.userPercent !== undefined &&
    result.cpuBreakdown.userPercent !== null &&
    (result.intervalMs === null || result.intervalMs <= 0 || result.observedProcessCount === 0)
  )
    invalid(`${path}.cpuBreakdown`, 'requires a positive interval and observed processes');
};

/**
 * Validate one retained observation before checking chronology across the history.
 * @param {unknown} value Value to validate.
 * @param {number} index Observation position within retained history.
 * @param {number} duration Total capture duration in milliseconds.
 * @returns {Sample} Validated retained observation.
 */
export const validateSample = (value: unknown, index: number, duration: number): Sample => {
  const path = `samples[${index}]`;
  const input = record(value, path);
  const result: Sample = {
    elapsedMs: number(input.elapsedMs, `${path}.elapsedMs`, duration),
    intervalMs: nullableNumber(input.intervalMs, `${path}.intervalMs`),
    observedCpuPercent: nullableNumber(input.observedCpuPercent, `${path}.observedCpuPercent`),
    observedRssBytes: nullableNumber(input.observedRssBytes, `${path}.observedRssBytes`, true),
    observedProcessCount: integer(
      input.observedProcessCount,
      `${path}.observedProcessCount`,
      0,
      MAX_TRACKED_PROCESSES,
    ),
    collectionDurationMs: number(
      input.collectionDurationMs,
      `${path}.collectionDurationMs`,
      duration,
    ),
    schedulingDelayMs: number(input.schedulingDelayMs, `${path}.schedulingDelayMs`),
    cpuQuality: quality(input.cpuQuality, `${path}.cpuQuality`),
    rssQuality: quality(input.rssQuality, `${path}.rssQuality`),
    ...(input.cpuBreakdown === undefined
      ? {}
      : { cpuBreakdown: sampleCpuBreakdown(input.cpuBreakdown, `${path}.cpuBreakdown`) }),
    ...(input.processes === undefined
      ? {}
      : { processes: sampleProcessDetails(input.processes, `${path}.processes`) }),
  };
  verifySampleAvailability(result, path);
  if (
    result.schedulingDelayMs > result.elapsedMs &&
    !nearTime(result.schedulingDelayMs, result.elapsedMs)
  )
    invalid(`${path}.schedulingDelayMs`, 'cannot exceed elapsed time');
  if (
    result.observedProcessCount === 0 &&
    (result.observedCpuPercent !== null || result.observedRssBytes !== null)
  )
    invalid(`${path}.observedProcessCount`, 'cannot be zero when a metric is available');
  if (
    result.intervalMs !== null &&
    result.intervalMs > result.elapsedMs &&
    !nearTime(result.intervalMs, result.elapsedMs)
  )
    invalid(`${path}.intervalMs`, 'cannot begin before the run');
  verifySampleProcesses(result, `${path}.processes`);
  return result;
};

const verifySampleChronology = (samples: readonly Sample[], dropped: number): void => {
  let previous: Sample | undefined;
  for (const current of samples) {
    if (previous && current.elapsedMs < previous.elapsedMs)
      invalid('samples', 'must have monotonic elapsed times');
    if (
      previous &&
      current.intervalMs !== null &&
      !nearTime(current.intervalMs, current.elapsedMs - previous.elapsedMs)
    )
      invalid('samples.intervalMs', 'must match elapsed time since the previous snapshot');
    previous = current;
  }
  if (dropped === 0 && samples[0] && samples[0].observedCpuPercent !== null)
    invalid('samples[0].observedCpuPercent', 'must be null for the initial baseline');
  if (dropped === 0 && samples[0] && samples[0].intervalMs !== null)
    invalid('samples[0].intervalMs', 'must be null for the initial baseline');
};

/**
 * Validate retained counts, time bounds, adjacent intervals, and the initial baseline.
 * @param {unknown} value Value to validate.
 * @param {readonly Sample[]} samples Retained observations in chronological order.
 * @param {number} maxSamples Configured retained-sample limit.
 * @returns {RunResult['history']} Validated retention metadata.
 */
export const validateHistory = (
  value: unknown,
  samples: readonly Sample[],
  maxSamples: number,
): RunResult['history'] => {
  const history = record(value, 'history');
  const collected = integer(history.collected, 'history.collected');
  const retained = integer(history.retained, 'history.retained', 0, maxSamples);
  const dropped = integer(history.dropped, 'history.dropped');
  const fromElapsedMs = nullableNumber(history.fromElapsedMs, 'history.fromElapsedMs');
  const toElapsedMs = nullableNumber(history.toElapsedMs, 'history.toElapsedMs');
  if (
    retained !== samples.length ||
    collected - retained !== dropped ||
    retained !== Math.min(collected, maxSamples)
  )
    invalid('history', 'has inconsistent collected, retained or dropped counts');
  if (
    fromElapsedMs !== (samples[0]?.elapsedMs ?? null) ||
    toElapsedMs !== (samples.at(-1)?.elapsedMs ?? null)
  )
    invalid('history', 'must match retained sample time bounds');
  verifySampleChronology(samples, dropped);
  return {
    collected,
    retained,
    dropped,
    fromElapsedMs,
    toElapsedMs,
    ...(history.processDetailsDropped === undefined
      ? {}
      : {
          processDetailsDropped: integer(
            history.processDetailsDropped,
            'history.processDetailsDropped',
            0,
            collected,
          ),
        }),
  };
};

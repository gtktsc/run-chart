import type { MetricQuality, RunResult, RunSummary, Sample } from '@model';

import {
  invalid,
  near,
  nullableNumber,
  number,
  quality,
  record,
  verifyBounds,
} from './result-values';

const availability = (available: boolean, metricQuality: MetricQuality, path: string): void => {
  if (available === (metricQuality === 'unavailable'))
    invalid(`${path}.quality`, 'must agree with metric availability');
};

const coverage = (available: boolean, coveredMs: number, path: string): void => {
  const hasCoverage = coveredMs > 0;
  if (available !== hasCoverage)
    invalid(`${path}.coveredMs`, 'must be positive exactly when the metric is available');
};

/**
 * Validate paired component observations independently from total CPU.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @returns {NonNullable<Sample['cpuBreakdown']>} Validated user and system CPU measurements.
 */
export const sampleCpuBreakdown = (
  value: unknown,
  path: string,
): NonNullable<Sample['cpuBreakdown']> => {
  const input = record(value, path);
  const result = {
    userPercent: nullableNumber(input.userPercent, `${path}.userPercent`),
    systemPercent: nullableNumber(input.systemPercent, `${path}.systemPercent`),
    quality: quality(input.quality, `${path}.quality`),
  };
  if ((result.userPercent === null) !== (result.systemPercent === null))
    invalid(path, 'must contain both CPU components or two null values');
  availability(result.userPercent !== null, result.quality, path);
  return result;
};

const cpuBreakdown = (
  value: unknown,
  duration: number,
): NonNullable<RunSummary['cpuBreakdown']> => {
  const path = 'summary.cpuBreakdown';
  const input = record(value, path);
  const result = {
    userMs: nullableNumber(input.userMs, `${path}.userMs`),
    systemMs: nullableNumber(input.systemMs, `${path}.systemMs`),
    coveredMs: number(input.coveredMs, `${path}.coveredMs`, duration),
    quality: quality(input.quality, `${path}.quality`),
  };
  if ((result.userMs === null) !== (result.systemMs === null))
    invalid(path, 'must contain both CPU components or two null values');
  availability(result.userMs !== null, result.quality, path);
  coverage(result.userMs !== null, result.coveredMs, path);
  return result;
};

const rssAverage = (value: unknown, duration: number): NonNullable<RunSummary['rssAverage']> => {
  const path = 'summary.rssAverage';
  const input = record(value, path);
  const result = {
    bytes: nullableNumber(input.bytes, `${path}.bytes`),
    coveredMs: number(input.coveredMs, `${path}.coveredMs`, duration),
    quality: quality(input.quality, `${path}.quality`),
  };
  availability(result.bytes !== null, result.quality, path);
  coverage(result.bytes !== null, result.coveredMs, path);
  return result;
};

const collection = (
  value: unknown,
  duration: number,
  collected: number,
): NonNullable<RunSummary['collection']> => {
  const path = 'summary.collection';
  const input = record(value, path);
  const result = {
    meanDurationMs: nullableNumber(input.meanDurationMs, `${path}.meanDurationMs`),
    maxDurationMs: nullableNumber(input.maxDurationMs, `${path}.maxDurationMs`),
    maxSchedulingDelayMs: nullableNumber(
      input.maxSchedulingDelayMs,
      `${path}.maxSchedulingDelayMs`,
    ),
  };
  for (const [key, value] of Object.entries(result)) {
    if ((value === null) !== (collected === 0))
      invalid(`${path}.${key}`, 'must agree with the collected sample count');
    if (value !== null && value > duration && !near(value, duration))
      invalid(`${path}.${key}`, 'cannot exceed the run duration');
  }
  if (
    result.meanDurationMs !== null &&
    result.maxDurationMs !== null &&
    result.meanDurationMs > result.maxDurationMs &&
    !near(result.meanDurationMs, result.maxDurationMs)
  )
    invalid(`${path}.meanDurationMs`, 'cannot exceed the maximum');
  if (
    result.meanDurationMs !== null &&
    result.maxDurationMs !== null &&
    result.meanDurationMs < result.maxDurationMs / collected &&
    !near(result.meanDurationMs, result.maxDurationMs / collected)
  )
    invalid(`${path}.meanDurationMs`, 'must include the maximum collection duration');
  return result;
};

/**
 * Omitted version-one additions remain omitted after parsing and serialization.
 * @param {Record<string, unknown>} input Untrusted fields from the saved summary.
 * @param {number} duration Total capture duration in milliseconds.
 * @param {number} collected Number of collected observations.
 * @returns {Pick<RunSummary, 'cpuBreakdown' | 'rssAverage' | 'collection'>} Validated optional whole-capture metrics.
 */
export const summaryMetrics = (
  input: Record<string, unknown>,
  duration: number,
  collected: number,
): Pick<RunSummary, 'cpuBreakdown' | 'rssAverage' | 'collection'> => ({
  ...(input.cpuBreakdown === undefined
    ? {}
    : { cpuBreakdown: cpuBreakdown(input.cpuBreakdown, duration) }),
  ...(input.rssAverage === undefined ? {} : { rssAverage: rssAverage(input.rssAverage, duration) }),
  ...(input.collection === undefined
    ? {}
    : { collection: collection(input.collection, duration, collected) }),
});

const verifyRetainedValue = (
  whole: number | null,
  retained: number | null,
  path: string,
  allowUnretained: boolean,
): void => {
  const equal = whole === null || retained === null ? whole === retained : near(whole, retained);
  if (!allowUnretained && !equal) invalid(path, 'must match the complete retained history');
  if (allowUnretained && retained !== null && (whole === null || (whole < retained && !equal)))
    invalid(path, 'cannot be smaller than the retained history');
};

const summaryQuality = (
  whole: MetricQuality,
  coveredMs: number,
  incomplete: boolean,
  path: string,
  dropped: boolean,
): void => {
  const expected = coveredMs === 0 ? 'unavailable' : incomplete ? 'partial' : 'complete';
  if ((!dropped && whole !== expected) || (dropped && incomplete && whole === 'complete'))
    invalid(`${path}.quality`, 'must match the observed metric coverage');
};

const observedCoverage = (
  coveredMs: number,
  result: Omit<RunResult, 'termination'>,
  path: string,
): void => {
  const lastObservation = result.history.toElapsedMs ?? 0;
  if (coveredMs > lastObservation && !near(coveredMs, lastObservation))
    invalid(`${path}.coveredMs`, 'cannot include time after the last observation');
};

const verifyCpuBreakdown = (result: Omit<RunResult, 'termination'>): void => {
  const whole = result.summary.cpuBreakdown;
  if (!whole) return;
  observedCoverage(whole.coveredMs, result, 'summary.cpuBreakdown');
  let userMs = 0;
  let systemMs = 0;
  let coveredMs = 0;
  let incomplete = false;
  const dropped = result.history.dropped > 0;
  result.samples.forEach((sample, index) => {
    const block = sample.cpuBreakdown;
    if (
      block &&
      block.userPercent !== null &&
      block.systemPercent !== null &&
      sample.intervalMs !== null &&
      sample.intervalMs > 0
    ) {
      userMs += (block.userPercent / 100) * sample.intervalMs;
      systemMs += (block.systemPercent / 100) * sample.intervalMs;
      coveredMs += sample.intervalMs;
      incomplete ||= block.quality === 'partial';
    } else if (index > 0 || dropped) incomplete = true;
  });
  const hasAdditionalCoverage = dropped && whole.coveredMs > coveredMs;
  verifyRetainedValue(
    whole.userMs,
    coveredMs === 0 ? null : userMs,
    'summary.cpuBreakdown.userMs',
    hasAdditionalCoverage,
  );
  verifyRetainedValue(
    whole.systemMs,
    coveredMs === 0 ? null : systemMs,
    'summary.cpuBreakdown.systemMs',
    hasAdditionalCoverage,
  );
  verifyRetainedValue(whole.coveredMs, coveredMs, 'summary.cpuBreakdown.coveredMs', dropped);
  summaryQuality(whole.quality, coveredMs, incomplete, 'summary.cpuBreakdown', dropped);
};

const retainedRssAverage = (result: Omit<RunResult, 'termination'>) => {
  let integral = 0;
  let coveredMs = 0;
  let incomplete = false;
  for (let index = 1; index < result.samples.length; index++) {
    const previous = result.samples[index - 1]!;
    const current = result.samples[index]!;
    const interval = current.elapsedMs - previous.elapsedMs;
    if (interval <= 0) continue;
    if (previous.observedRssBytes === null || current.observedRssBytes === null) incomplete = true;
    else {
      integral += (previous.observedRssBytes / 2 + current.observedRssBytes / 2) * interval;
      coveredMs += interval;
      incomplete ||= previous.rssQuality === 'partial' || current.rssQuality === 'partial';
    }
  }
  return { integral, coveredMs, incomplete };
};

const verifyRssAverage = (result: Omit<RunResult, 'termination'>): void => {
  const whole = result.summary.rssAverage;
  if (!whole) return;
  observedCoverage(whole.coveredMs, result, 'summary.rssAverage');
  const { integral, coveredMs, incomplete } = retainedRssAverage(result);
  const dropped = result.history.dropped > 0;
  verifyRetainedValue(whole.coveredMs, coveredMs, 'summary.rssAverage.coveredMs', dropped);
  if (!dropped)
    verifyRetainedValue(
      whole.bytes,
      coveredMs === 0 ? null : integral / coveredMs,
      'summary.rssAverage.bytes',
      false,
    );
  else if (coveredMs > 0)
    verifyRetainedValue(
      whole.bytes === null ? null : whole.bytes * whole.coveredMs,
      integral,
      'summary.rssAverage.bytes',
      true,
    );
  const maximum = result.summary.maxObservedRssBytes;
  if (
    whole.bytes !== null &&
    (maximum === null || (whole.bytes > maximum && !near(whole.bytes, maximum)))
  )
    invalid('summary.rssAverage.bytes', 'cannot exceed the whole-run maximum RSS');
  if (dropped && whole.bytes !== null && maximum !== null)
    verifyBounds(
      whole.bytes * whole.coveredMs,
      integral,
      integral + maximum * Math.max(0, whole.coveredMs - coveredMs),
      'summary.rssAverage.bytes',
    );
  summaryQuality(whole.quality, coveredMs, incomplete, 'summary.rssAverage', dropped);
};

const verifyCollection = (result: Omit<RunResult, 'termination'>): void => {
  const whole = result.summary.collection;
  if (!whole) return;
  let total = 0;
  let maximum: number | null = null;
  let delay: number | null = null;
  for (const sample of result.samples) {
    total += sample.collectionDurationMs;
    maximum = Math.max(maximum ?? 0, sample.collectionDurationMs);
    delay = Math.max(delay ?? 0, sample.schedulingDelayMs);
  }
  const dropped = result.history.dropped > 0;
  verifyRetainedValue(whole.maxDurationMs, maximum, 'summary.collection.maxDurationMs', dropped);
  verifyRetainedValue(
    whole.maxSchedulingDelayMs,
    delay,
    'summary.collection.maxSchedulingDelayMs',
    dropped,
  );
  verifyRetainedValue(
    whole.meanDurationMs,
    result.history.collected === 0 ? null : total / result.history.collected,
    'summary.collection.meanDurationMs',
    dropped,
  );
  if (dropped && whole.meanDurationMs !== null && whole.maxDurationMs !== null) {
    const unretainedMaximum =
      whole.maxDurationMs > (maximum ?? 0) && !near(whole.maxDurationMs, maximum ?? 0)
        ? whole.maxDurationMs
        : 0;
    verifyBounds(
      whole.meanDurationMs * result.history.collected,
      total + unretainedMaximum,
      total + result.history.dropped * whole.maxDurationMs,
      'summary.collection.meanDurationMs',
    );
  }
};

/**
 * Whole-run additions must cover retained evidence without extrapolating missing history.
 * @param {Omit<RunResult, 'termination'>} result Capture evidence to validate or render.
 */
export const verifySummaryMetrics = (result: Omit<RunResult, 'termination'>): void => {
  verifyCpuBreakdown(result);
  verifyRssAverage(result);
  verifyCollection(result);
};

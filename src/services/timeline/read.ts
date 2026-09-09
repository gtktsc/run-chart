import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { TextDecoder } from 'node:util';

import { ERROR_CODES } from '@constants';
import type { RunResult, Sample } from '@model';
import { RunChartError } from '@services/errors';
import { createHistory } from '@services/sampling/history';
import type { HistoryState } from '@services/sampling/types';
import { validateResult } from '@services/validation/result';
import { validateSample } from '@services/validation/result-history';
import { invalid, near, nearTime, record } from '@services/validation/result-values';

import { MAX_RECORD_BYTES, MAX_SAMPLE_BYTES, TIMELINE_HEADER, timelineError } from './format';

/** Opens only regular files; callers keep one descriptor across validation and replay.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<FileHandle>} Open regular-file descriptor owned by the caller.
 */
export const openTimeline = async (path: string): Promise<FileHandle> => {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!(await file.stat()).isFile())
        throw new RunChartError(ERROR_CODES.IO, 'Timeline input must be a regular file', { path });
      return file;
    } catch (cause) {
      await file.close();
      throw cause;
    }
  } catch (cause) {
    throw timelineError(path, cause);
  }
};

async function* records(
  file: FileHandle,
  size: number,
): AsyncGenerator<{ value: unknown; bytes: number }> {
  let position = 0;
  let chunks: Buffer[] = [];
  let length = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parse = (): { value: unknown; bytes: number } => {
    const bytes = length;
    let value: unknown;
    try {
      value = JSON.parse(decoder.decode(Buffer.concat(chunks, length)));
    } catch (cause) {
      throw new RunChartError(
        ERROR_CODES.INVALID_RESULT,
        'Timeline record must be valid UTF-8 JSON',
        { cause },
      );
    }
    chunks = [];
    length = 0;
    return { value, bytes };
  };
  while (position < size) {
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, size - position));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
    if (!bytesRead) break;
    position += bytesRead;
    let start = 0;
    for (let index = 0; index < bytesRead; index++) {
      if (buffer[index] !== 10) continue;
      const piece = buffer.subarray(start, index);
      length += piece.length;
      if (length > MAX_RECORD_BYTES)
        throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Timeline record exceeds 64 MiB');
      chunks.push(piece);
      yield parse();
      start = index + 1;
    }
    if (start < bytesRead) {
      const piece = buffer.subarray(start, bytesRead);
      length += piece.length;
      if (length > MAX_RECORD_BYTES)
        throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Timeline record exceeds 64 MiB');
      chunks.push(piece);
    }
  }
  if (length)
    invalid('timeline', 'ends with an incomplete record; every record must end with a newline');
}

const equivalent = (actual: unknown, expected: unknown, path: string): void => {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (!Number.isFinite(expected) || !near(actual, expected))
      invalid(path, 'does not match the complete timeline');
  } else if (Array.isArray(actual)) {
    if (!Array.isArray(expected) || actual.length !== expected.length)
      return invalid(path, 'does not match the complete timeline');
    actual.forEach((value, index) => equivalent(value, expected[index], `${path}[${index}]`));
  } else if (actual !== null && typeof actual === 'object') {
    const expectedRecord = record(expected, path);
    for (const [key, value] of Object.entries(actual))
      equivalent(value, expectedRecord[key], `${path}.${key}`);
  } else if (actual !== expected) invalid(path, 'does not match the complete timeline');
};

const validateFooter = (
  value: unknown,
  aggregate: HistoryState,
  count: number,
  previous: Sample | undefined,
  maxCollectionDuration: number,
): RunResult => {
  const footer = validateResult(value);
  const observed = aggregate.finish(footer.durationMs);
  if (footer.history.collected !== count)
    invalid('timeline.footer.history.collected', 'must match the number of sample records');
  if ((previous?.elapsedMs ?? 0) > footer.durationMs || maxCollectionDuration > footer.durationMs)
    invalid('timeline.samples', 'cannot extend beyond the run duration');
  equivalent(footer.summary, observed.summary, 'timeline.footer.summary');
  equivalent(
    footer.measurement.cpuQuality,
    observed.cpuQuality,
    'timeline.footer.measurement.cpuQuality',
  );
  equivalent(
    footer.measurement.rssQuality,
    observed.rssQuality,
    'timeline.footer.measurement.rssQuality',
  );
  const retained = observed.samples.slice(observed.samples.length - footer.history.retained);
  footer.samples.forEach((sample, index) => {
    if (JSON.stringify(retained[index]) !== JSON.stringify(sample))
      invalid('timeline.footer.samples', 'must match the retained tail of the complete timeline');
  });
  return footer;
};

const timelineSample = (
  input: Record<string, unknown>,
  bytes: number,
  count: number,
  previous: Sample | undefined,
): Sample => {
  if (input.type !== 'sample')
    invalid('timeline.record.type', 'must be sample or footer after the header');
  if (bytes > MAX_SAMPLE_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Timeline sample exceeds 1 MiB');
  if (!Number.isSafeInteger(input.sequence) || input.sequence !== count + 1)
    invalid('timeline.sequence', 'must increase by one starting at 1');
  const sample = validateSample(input.sample, count, Number.MAX_SAFE_INTEGER);
  if (!previous && (sample.intervalMs !== null || sample.observedCpuPercent !== null))
    invalid('timeline.samples[0]', 'must be an initial baseline without a CPU interval');
  if (
    previous &&
    (sample.elapsedMs < previous.elapsedMs ||
      (sample.intervalMs !== null &&
        !nearTime(sample.intervalMs, sample.elapsedMs - previous.elapsedMs)))
  )
    invalid('timeline.samples', 'must have monotonic times and adjacent matching intervals');
  return sample;
};

/** Streams validated records and verifies the footer against statistics over every sample.
 * @param {FileHandle} file - Open timeline descriptor retained across validation and replay.
 * @returns {AsyncGenerator<Sample, RunResult>} Validated samples followed by their verified final result.
 */
export async function* scanTimeline(file: FileHandle): AsyncGenerator<Sample, RunResult> {
  const before = await file.stat({ bigint: true });
  if (before.size > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RunChartError(
      ERROR_CODES.FILE_TOO_LARGE,
      'Timeline exceeds supported filesystem offsets',
    );
  const aggregate = createHistory(100_000);
  let count = 0;
  let previous: Sample | undefined;
  let maxCollectionDuration = 0;
  let header = false;
  let footer: RunResult | undefined;
  for await (const { value, bytes } of records(file, Number(before.size))) {
    const input = record(value, 'timeline.record');
    if (!header) {
      if (
        input.type !== TIMELINE_HEADER.type ||
        input.format !== TIMELINE_HEADER.format ||
        input.schemaVersion !== 1
      )
        invalid('timeline.header', 'must identify run-chart-timeline schemaVersion 1');
      header = true;
      continue;
    }
    if (footer) invalid('timeline', 'cannot contain records after its footer');
    if (input.type === 'footer') {
      footer = validateFooter(input.result, aggregate, count, previous, maxCollectionDuration);
      continue;
    }
    const sample = timelineSample(input, bytes, count, previous);
    previous = sample;
    maxCollectionDuration = Math.max(maxCollectionDuration, sample.collectionDurationMs);
    aggregate.add(sample);
    count++;
    yield sample;
  }
  if (!header || !footer)
    return invalid('timeline', 'is incomplete; a header and final result footer are required');
  const after = await file.stat({ bigint: true });
  if (
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  )
    invalid('timeline', 'changed during reading');
  return footer;
}

/** Fully validates a stream while retaining only bounded summary and tail state.
 * @param {FileHandle} file - Open timeline descriptor retained across validation and replay.
 * @returns {Promise<RunResult>} Validated artifact or requested file contents.
 */
export const validateOpenTimeline = async (file: FileHandle): Promise<RunResult> => {
  const scan = scanTimeline(file);
  while (true) {
    const next = await scan.next();
    if (next.done) return next.value;
  }
};

/** Validates the complete timeline and returns its original bounded final result.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<RunResult>} Validated artifact or requested file contents.
 */
export const validateTimeline = async (path: string): Promise<RunResult> => {
  const file = await openTimeline(path);
  try {
    return await validateOpenTimeline(file);
  } catch (cause) {
    throw timelineError(path, cause);
  } finally {
    await file.close();
  }
};

/** Validates before yielding any sample, then replays through the same open descriptor.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {AsyncGenerator<Sample>} Samples replayed only after complete timeline validation.
 */
export async function* iterateTimelineSamples(path: string): AsyncGenerator<Sample> {
  const file = await openTimeline(path);
  try {
    await validateOpenTimeline(file);
    yield* scanTimeline(file);
  } catch (cause) {
    throw timelineError(path, cause);
  } finally {
    await file.close();
  }
}

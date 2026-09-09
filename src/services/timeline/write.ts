import { type FileHandle, link, lstat, open, unlink } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import type { TimelineOptions, TimelineWriter } from '@model/timeline';
import { RunChartError } from '@services/errors';
import { serializeResult } from '@services/serialization/serialize';
import { validateSample } from '@services/validation/result-history';

import { errorCode, MAX_SAMPLE_BYTES, TIMELINE_HEADER, timelineError } from './format';
import { validateTimeline } from './read';

/** Reserves a private partial file before collection; sample writes never block the collector.
 * @param {string} path - Filesystem path for the artifact.
 * @param {TimelineOptions} [options] - Options controlling the operation.
 * @returns {Promise<TimelineWriter>} Private timeline writer with bounded asynchronous sample buffering.
 */
export const prepareTimeline = async (
  path: string,
  options: TimelineOptions = {},
): Promise<TimelineWriter> => {
  if (typeof path !== 'string' || !path || path.includes('\0'))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Timeline path must be a nonempty filesystem path',
    );
  if (options === null || typeof options !== 'object' || Array.isArray(options))
    throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Timeline options must be an object');
  const maxQueuedBytes = options.maxQueuedBytes ?? 1024 * 1024;
  if (
    !Number.isSafeInteger(maxQueuedBytes) ||
    maxQueuedBytes < 1 ||
    maxQueuedBytes > 64 * 1024 * 1024
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Timeline maxQueuedBytes must be an integer between 1 and 67108864',
    );
  const partialPath = `${path}.partial`;
  const file = await (async () => {
    try {
      try {
        await lstat(path);
        throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      } catch (cause) {
        if (errorCode(cause) !== 'ENOENT') throw cause;
      }
      return await open(partialPath, 'wx', 0o600);
    } catch (cause) {
      throw timelineError(path, cause);
    }
  })();
  try {
    await file.writeFile(`${JSON.stringify(TIMELINE_HEADER)}\n`, 'utf8');
  } catch (cause) {
    await file.close();
    await unlink(partialPath);
    throw timelineError(partialPath, cause);
  }
  return createTimelineWriter(path, partialPath, file, maxQueuedBytes);
};

const createTimelineWriter = (
  path: string,
  partialPath: string,
  file: FileHandle,
  maxQueuedBytes: number,
): TimelineWriter => {
  let failure: unknown;
  let hasFailure = false;
  let stopping = false;
  let closed = false;
  let sequence = 0;
  let queuedBytes = 0;
  const queue: { line: string; bytes: number }[] = [];
  let draining: Promise<void> | undefined;
  let completion: Promise<void> | undefined;
  const fail = (cause: unknown): void => {
    if (!hasFailure) {
      failure = cause;
      hasFailure = true;
    }
  };
  const drain = (): void => {
    if (draining) return;
    draining = (async () => {
      while (queue.length > 0) {
        const record = queue.shift()!;
        if (!hasFailure) {
          try {
            await file.writeFile(record.line, 'utf8');
          } catch (cause) {
            fail(cause);
          }
        }
        queuedBytes -= record.bytes;
      }
    })().finally(() => {
      draining = undefined;
    });
  };
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      await file.close();
    } catch (cause) {
      fail(cause);
    }
  };
  const finalize = async (result?: RunResult): Promise<void> => {
    stopping = true;
    await draining;
    try {
      if (result && !hasFailure) {
        if (result.history.collected !== sequence)
          throw new RunChartError(
            ERROR_CODES.INVALID_RESULT,
            'Timeline sample count does not match result history',
          );
        const validated: unknown = JSON.parse(serializeResult(result));
        await file.writeFile(`${JSON.stringify({ type: 'footer', result: validated })}\n`, 'utf8');
        await file.sync();
      }
    } catch (cause) {
      fail(cause);
    }
    await close();
    if (hasFailure) throw timelineError(partialPath, failure);
    if (!result) {
      if (sequence === 0) await unlink(partialPath);
      return;
    }
    try {
      await validateTimeline(partialPath);
      await link(partialPath, path);
      await unlink(partialPath);
    } catch (cause) {
      fail(cause);
      throw timelineError(path, cause);
    }
  };
  const writer: TimelineWriter = {
    partialPath,
    error: undefined,
    add: (sample, nextSequence) => {
      if (hasFailure || stopping) return;
      try {
        if (!Number.isSafeInteger(nextSequence) || nextSequence !== sequence + 1)
          throw new RunChartError(
            ERROR_CODES.INVALID_RESULT,
            'Timeline sequence must increase by one starting at 1',
          );
        const validated = validateSample(sample, sequence, Number.MAX_SAFE_INTEGER);
        const line = `${JSON.stringify({ type: 'sample', sequence: nextSequence, sample: validated })}\n`;
        const bytes = Buffer.byteLength(line);
        if (bytes > MAX_SAMPLE_BYTES || queuedBytes + bytes > maxQueuedBytes)
          throw new RunChartError(
            ERROR_CODES.IO,
            'Timeline sample queue overflow; partial file retained',
            { path: partialPath },
          );
        sequence = nextSequence;
        queuedBytes += bytes;
        queue.push({ line, bytes });
        drain();
      } catch (cause) {
        fail(cause);
      }
    },
    finish: (result) => (completion ??= finalize(result)),
    abort: () => (completion ??= finalize()),
  };
  return Object.defineProperty(writer, 'error', {
    enumerable: true,
    configurable: true,
    get: () => (hasFailure ? timelineError(partialPath, failure) : undefined),
  });
};

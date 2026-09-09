import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { TextDecoder } from 'node:util';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { RunResult } from '@model';
import { RunChartError } from '@services/errors';

import { parseResult } from './parse';
import { serializeResult } from './serialize';

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

const removeTemporaryFile = async (path: string): Promise<void> => {
  try {
    await unlink(path);
  } catch (cause) {
    if (errorCode(cause) !== 'ENOENT')
      throw new RunChartError(ERROR_CODES.IO, 'Cannot remove temporary result file', {
        path,
        cause,
      });
  }
};

/** Reads only regular files, bounded even if a file grows after the initial size check.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<string>} Validated artifact or requested file contents.
 */
export const readJsonFileText = async (path: string): Promise<string> => {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile())
        throw new RunChartError(ERROR_CODES.IO, 'Result input must be a regular file', { path });
      if (metadata.size > MAX_JSON_BYTES)
        throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Result file exceeds 64 MiB', { path });
      const chunks: Buffer[] = [];
      let length = 0;
      while (true) {
        const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_JSON_BYTES - length + 1));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        length += bytesRead;
        if (length > MAX_JSON_BYTES)
          throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'Result file exceeds 64 MiB', {
            path,
          });
        chunks.push(buffer.subarray(0, bytesRead));
      }
      let json: string;
      try {
        json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length));
      } catch (cause) {
        throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Result file is not valid UTF-8', {
          path,
          cause,
        });
      }
      return json;
    } finally {
      await file.close();
    }
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(ERROR_CODES.IO, 'Cannot read result file', { path, cause });
  }
};

/** Validate the original schema-one result after bounded UTF-8 file reading.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<RunResult>} Validated artifact or requested file contents.
 */
export const readResultFile = async (path: string): Promise<RunResult> =>
  parseResult(await readJsonFileText(path));

/** Prepares private output before execution; publication still checks for concurrent writers.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<object>} Private output publication and cleanup callbacks.
 */
export const prepareTextFile = async (path: string) => {
  if (typeof path !== 'string' || path.length === 0 || path.includes('\0'))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Output requires a nonempty path without NUL.',
    );
  const temporary = join(dirname(path), `.${basename(path).slice(0, 80)}.${randomUUID()}.tmp`);
  let file: Awaited<ReturnType<typeof open>>;
  try {
    try {
      await lstat(path);
      throw new RunChartError(ERROR_CODES.FILE_EXISTS, 'Result destination already exists', {
        path,
      });
    } catch (cause) {
      if (errorCode(cause) !== 'ENOENT') throw cause;
    }
    file = await open(temporary, 'wx', 0o600);
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(ERROR_CODES.IO, 'Cannot prepare result file before execution', {
      path,
      cause,
    });
  }
  let closed = false;
  let removed = false;
  let published = false;
  const close = async () => {
    if (!closed) {
      closed = true;
      await file.close();
    }
  };
  return {
    publish: async (text: string): Promise<void> => {
      if (closed || published)
        throw new RunChartError(ERROR_CODES.IO, 'Result output is already closed', { path });
      try {
        await file.writeFile(text, 'utf8');
        await file.sync();
        await close();
        await link(temporary, path);
        published = true;
      } catch (cause) {
        throw new RunChartError(
          errorCode(cause) === 'EEXIST' ? ERROR_CODES.FILE_EXISTS : ERROR_CODES.IO,
          errorCode(cause) === 'EEXIST'
            ? 'Result destination already exists'
            : 'Cannot write result file',
          { path, cause },
        );
      }
    },
    dispose: async (): Promise<void> => {
      try {
        await close();
      } finally {
        if (!removed) {
          await removeTemporaryFile(temporary);
          removed = true;
        }
      }
    },
  };
};

/** Publishes a private complete file atomically through a no-clobber hard link.
 * @param {string} path - Filesystem path for the artifact.
 * @param {RunResult} result - Validated measurement or saved artifact.
 * @returns {Promise<void>} Completion after the operation and cleanup finish.
 */
export const writeResultFile = async (path: string, result: RunResult): Promise<void> => {
  const json = serializeResult(result);
  const output = await prepareTextFile(path);
  try {
    await output.publish(json);
  } finally {
    await output.dispose();
  }
};

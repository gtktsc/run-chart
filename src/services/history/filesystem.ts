import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { RunChartError } from '@services/errors';

/** Read an operating-system error code without assuming its source.
 * @param {unknown} cause - Failed filesystem operation.
 * @returns {string | undefined} Reported system error code.
 */
export const historyErrorCode = (cause: unknown): string | undefined =>
  typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
    ? cause.code
    : undefined;

/** Preserve domain failures and wrap filesystem errors with their public path.
 * @param {string} message - Actionable operation description.
 * @param {string} path - Affected history path.
 * @param {unknown} cause - Original failure.
 * @returns {RunChartError} Structured history failure.
 */
export const historyIoError = (message: string, path: string, cause?: unknown): RunChartError =>
  cause instanceof RunChartError
    ? cause
    : new RunChartError(ERROR_CODES.IO, message, { path, cause });

/** Remove an owned temporary file, allowing already completed publication cleanup.
 * @param {string} path - Owned temporary history file.
 * @returns {Promise<void>} Completion after removal or confirmed absence.
 */
export const removeHistoryFile = async (path: string): Promise<void> => {
  try {
    await unlink(path);
  } catch (cause) {
    if (historyErrorCode(cause) !== 'ENOENT')
      throw historyIoError('Cannot remove temporary history file.', path, cause);
  }
};

const canonicalDestination = async (path: string): Promise<string> => {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch (cause) {
    if (historyErrorCode(cause) !== 'ENOENT') throw cause;
    const parent = dirname(absolute);
    if (parent === absolute) throw cause;
    return join(await canonicalDestination(parent), relative(parent, absolute));
  }
};

const containsPath = (directory: string, path: string): boolean => {
  const child = relative(directory, path);
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`));
};

const syncCreatedDirectories = async (directory: string, firstCreated: string): Promise<void> => {
  const boundary = dirname(await realpath(firstCreated));
  let current = directory;
  while (current !== boundary) {
    await syncHistoryDirectory(current);
    current = dirname(current);
  }
  await syncHistoryDirectory(boundary);
};

/** Validate an existing private store without creating files or directories.
 * @param {string} directory - Explicit history directory.
 * @returns {Promise<string>} Canonical private directory.
 */
export const openStoreDirectory = async (directory: string): Promise<string> => {
  if (typeof directory !== 'string' || !directory || directory.includes('\0'))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History requires a nonempty directory without NUL.',
    );
  try {
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0)
      throw historyIoError(
        'History directory must be a private directory (mode 0700), not a symlink.',
        directory,
      );
    return await realpath(directory);
  } catch (cause) {
    throw historyIoError('Cannot open history directory.', directory, cause);
  }
};

/** Create or validate a private history directory before starting a workload.
 * @param {string} directory - Explicit history directory.
 * @param {readonly string[]} otherPaths - Workload outputs that must stay outside the store.
 * @returns {Promise<string>} Canonical private store directory.
 */
export const prepareStoreDirectory = async (
  directory: string,
  otherPaths: readonly string[] = [],
): Promise<string> => {
  if (typeof directory !== 'string' || !directory || directory.includes('\0'))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History requires a nonempty directory without NUL.',
    );
  try {
    const destination = await canonicalDestination(directory);
    for (const path of otherPaths) {
      if (typeof path !== 'string' || !path || path.includes('\0'))
        throw new RunChartError(
          ERROR_CODES.INVALID_ARGUMENT,
          'Output requires a nonempty path without NUL.',
        );
      const output = await canonicalDestination(path);
      if (containsPath(destination, output) || containsPath(output, destination))
        throw new RunChartError(
          ERROR_CODES.INVALID_ARGUMENT,
          'Workload outputs and history directory must not overlap.',
          { path },
        );
    }
    const firstCreated = await mkdir(directory, { recursive: true, mode: 0o700 });
    const root = await openStoreDirectory(directory);
    if (firstCreated !== undefined) await syncCreatedDirectories(root, firstCreated);
    return root;
  } catch (cause) {
    throw historyIoError(
      'Cannot prepare history directory; workload was not started.',
      directory,
      cause,
    );
  }
};

/** Resolve an inert relative reference and reject symlinks in existing path components.
 * @param {string} directory - Canonical history directory.
 * @param {string} reference - Slash-separated relative artifact reference.
 * @returns {Promise<string>} Validated absolute artifact path.
 */
export const storePath = async (directory: string, reference: string): Promise<string> => {
  const parts = typeof reference === 'string' ? reference.split('/') : [];
  if (
    !parts.length ||
    parts.some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'History artifact reference must stay inside its store.',
    );
  let path = directory;
  for (const part of parts) {
    path = join(path, part);
    try {
      const metadata = await lstat(path);
      if (metadata.isSymbolicLink())
        throw historyIoError('History paths must not contain symlinks.', path);
    } catch (cause) {
      if (historyErrorCode(cause) !== 'ENOENT')
        throw historyIoError('Cannot resolve history artifact.', path, cause);
    }
  }
  return path;
};

/** Read bounded bytes through a regular-file descriptor without following symlinks.
 * @param {string} path - Catalog or archived JSON file.
 * @returns {Promise<Buffer>} Complete bounded file contents.
 */
export const readStoreBytes = async (path: string): Promise<Buffer> => {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile()) throw historyIoError('History input must be a regular file.', path);
      if (metadata.size > MAX_JSON_BYTES)
        throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'History text exceeds 64 MiB.', {
          path,
        });
      const chunks: Buffer[] = [];
      let length = 0;
      while (true) {
        const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_JSON_BYTES - length + 1));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        length += bytesRead;
        if (length > MAX_JSON_BYTES)
          throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'History text exceeds 64 MiB.', {
            path,
          });
        chunks.push(buffer.subarray(0, bytesRead));
      }
      return Buffer.concat(chunks, length);
    } finally {
      await file.close();
    }
  } catch (cause) {
    throw historyIoError('Cannot read history file.', path, cause);
  }
};

/** Decode a bounded history file without replacing invalid UTF-8 bytes.
 * @param {string} path - Catalog or archived JSON path.
 * @returns {Promise<string>} Strict UTF-8 text.
 */
export const readStoreText = async (path: string): Promise<string> => {
  const bytes = await readStoreBytes(path);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'History text must be valid UTF-8.', {
      path,
      cause,
    });
  }
};

/** Sync directory entries after publication on supported local filesystems.
 * @param {string} directory - Directory whose entries changed.
 * @returns {Promise<void>} Completion after sync and descriptor cleanup.
 */
export const syncHistoryDirectory = async (directory: string): Promise<void> => {
  const file = await open(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await file.sync();
  } finally {
    await file.close();
  }
};

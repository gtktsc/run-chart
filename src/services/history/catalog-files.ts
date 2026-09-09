import { randomUUID } from 'node:crypto';
import { lstat, open, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { RunChartError } from '@services/errors';

import {
  historyErrorCode,
  historyIoError,
  removeHistoryFile,
  storePath,
  syncHistoryDirectory,
} from './filesystem';

const removeOwnedLock = async (path: string, dev: number, ino: number): Promise<void> => {
  try {
    const current = await lstat(path);
    if (current.dev === dev && current.ino === ino) await removeHistoryFile(path);
  } catch (cause) {
    if (historyErrorCode(cause) !== 'ENOENT')
      throw historyIoError('Cannot release history lock.', path, cause);
  }
};

const acquireLock = async (path: string): Promise<Awaited<ReturnType<typeof open>>> => {
  const deadline = performance.now() + 2000;
  while (true) {
    try {
      return await open(path, 'wx', 0o600);
    } catch (cause) {
      if (historyErrorCode(cause) !== 'EEXIST')
        throw historyIoError('Cannot lock history catalog.', path, cause);
      if (performance.now() >= deadline)
        throw historyIoError(
          'History is locked. Retry; remove .history.lock only after verifying that no history writer remains.',
          path,
        );
      await delay(25);
    }
  }
};

/** Serialize a catalog update without taking ownership of another writer's lock.
 * @param {string} directory - Canonical private store directory.
 * @param {() => Promise<T>} update - Read-modify-publish operation performed under the lock.
 * @returns {Promise<T>} Result after lock cleanup.
 */
export const withCatalogLock = async <T>(
  directory: string,
  update: () => Promise<T>,
): Promise<T> => {
  const path = join(directory, '.history.lock');
  const file = await acquireLock(path);
  let identity: { dev: number; ino: number } | undefined;
  try {
    try {
      identity = await file.stat();
    } catch (cause) {
      throw historyIoError(
        'Cannot inspect history lock. Verify that no writer remains before removing .history.lock.',
        path,
        cause,
      );
    }
    await file.writeFile(
      JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
      'utf8',
    );
    return await update();
  } finally {
    try {
      await file.close();
    } finally {
      if (identity) await removeOwnedLock(path, identity.dev, identity.ino);
    }
  }
};

/** Replace a complete catalog atomically; caller owns the catalog lock.
 * @param {string} directory - Canonical private store directory.
 * @param {string | Buffer} text - Validated catalog or original backup bytes.
 * @param {string} name - Catalog or backup basename.
 * @returns {Promise<void>} Completion after publication and temporary cleanup.
 */
export const replaceCatalog = async (
  directory: string,
  text: string | Buffer,
  name = 'runs.csv',
): Promise<void> => {
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'History catalog exceeds 64 MiB.');
  const destination = await storePath(directory, name);
  const temporary = join(directory, `.catalog-${randomUUID()}.tmp`);
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(text, 'utf8');
    await file.sync();
    await file.close();
    file = undefined;
    await rename(temporary, destination);
    await syncHistoryDirectory(directory);
  } catch (cause) {
    throw historyIoError(
      'Cannot publish history catalog; archived captures remain available for rebuild.',
      destination,
      cause,
    );
  } finally {
    try {
      await file?.close();
    } finally {
      await removeHistoryFile(temporary);
    }
  }
};

import { lstat } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import type { HistoryEntry } from '@model/history';
import { RunChartError } from '@services/errors';

import { replaceCatalog, withCatalogLock } from './catalog-files';
import { decodeHistoryCatalog, encodeHistoryCatalog } from './codec';
import { historyErrorCode, historyIoError, readStoreText, storePath } from './filesystem';

/** Read a catalog without treating corruption or unreadability as an empty store.
 * @param {string} directory - Canonical private history directory.
 * @returns {Promise<readonly HistoryEntry[]>} All validated entries, or none before first publication.
 */
export const readCatalog = async (directory: string): Promise<readonly HistoryEntry[]> => {
  const path = await storePath(directory, 'runs.csv');
  try {
    await lstat(path);
  } catch (cause) {
    if (historyErrorCode(cause) === 'ENOENT') return [];
    throw historyIoError('Cannot inspect history catalog.', path, cause);
  }
  return decodeHistoryCatalog(await readStoreText(path));
};

/** Publish new references only after artifacts exist, retaining concurrent writers' entries.
 * @param {string} directory - Canonical private history directory.
 * @param {readonly HistoryEntry[]} additions - Newly archived, validated measurements.
 * @returns {Promise<void>} Completion after the atomic catalog update.
 */
export const addCatalogEntries = async (
  directory: string,
  additions: readonly HistoryEntry[],
): Promise<void> => {
  await withCatalogLock(directory, async () => {
    const entries = new Map((await readCatalog(directory)).map((entry) => [entry.id, entry]));
    for (const entry of additions) {
      const existing = entries.get(entry.id);
      if (existing && (existing.sha256 !== entry.sha256 || existing.artifact !== entry.artifact))
        throw new RunChartError(
          ERROR_CODES.INVALID_RESULT,
          'History ID conflicts with an existing artifact.',
        );
      entries.set(entry.id, { ...entry, timeline: entry.timeline ?? existing?.timeline ?? null });
    }
    await replaceCatalog(directory, await encodeHistoryCatalog([...entries.values()]));
  });
};

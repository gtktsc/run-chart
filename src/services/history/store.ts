import { dirname } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import type { HistoryEntry, HistoryQueryOptions, HistorySaveOptions } from '@model/history';
import type { ObservationResult } from '@model/observation';
import type { SeriesResult } from '@model/series';
import { RunChartError } from '@services/errors';
import { isTimelineFile } from '@services/serialization/artifact-kind';
import { isSeriesResult, readSavedArtifact } from '@services/serialization/saved';
import { serializeResult } from '@services/serialization/serialize';
import { validateTimeline } from '@services/timeline/read';

import {
  archiveMeasurement,
  artifactDigest,
  parseMeasurement,
  serializeMeasurement,
} from './archive';
import { addCatalogEntries, readCatalog } from './catalog';
import { replaceCatalog, withCatalogLock } from './catalog-files';
import { encodeHistoryCatalog, HISTORY_COLUMNS } from './codec';
import {
  openStoreDirectory,
  prepareStoreDirectory,
  readStoreBytes,
  readStoreText,
  storePath,
} from './filesystem';
import { projectHistoryEntry } from './projection';
import { normalizeHistoryQueryOptions, queryHistoryEntries } from './query';
import { historyPathExists, scanHistoryArchive } from './rebuild';
import { archiveHistorySeries } from './series-archive';

/** Prepare private writable history and validate existing catalog before capture starts.
 * @param {string} directory - Explicit history directory.
 * @param {readonly string[]} otherPaths - Other workload artifacts that must stay outside history.
 * @returns {Promise<void>} Completion before workload execution.
 */
export const prepareHistoryDirectory = async (
  directory: string,
  otherPaths: readonly string[] = [],
): Promise<void> => {
  const root = await prepareStoreDirectory(directory, otherPaths);
  await prepareStoreDirectory(await storePath(root, 'artifacts'));
  await prepareStoreDirectory(await storePath(root, 'series'));
  await withCatalogLock(root, async () => {
    const entries = await readCatalog(root);
    if (!(await historyPathExists(await storePath(root, 'runs.csv'))))
      await replaceCatalog(root, await encodeHistoryCatalog(entries));
  });
};

/** Archive a validated measurement and atomically add its transformed CSV history.
 * @param {string} directory - Explicit private history directory.
 * @param {RunResult | ObservationResult} result - Captured public measurement.
 * @param {HistorySaveOptions} options - Optional complete run timeline.
 * @returns {Promise<HistoryEntry>} Stable reference after successful catalog publication.
 */
export const saveHistoryResult = async (
  directory: string,
  result: RunResult | ObservationResult,
  options: HistorySaveOptions = {},
): Promise<HistoryEntry> => {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    (options.timeline !== undefined &&
      (typeof options.timeline !== 'string' ||
        !options.timeline ||
        options.timeline.includes('\0')))
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History options require an optional nonempty timeline path.',
    );
  serializeMeasurement(result);
  await prepareHistoryDirectory(directory);
  const root = await openStoreDirectory(directory);
  const entry = await archiveMeasurement(root, result, options.timeline);
  await addCatalogEntries(root, [entry]);
  return (await readCatalog(root)).find((saved) => saved.id === entry.id)!;
};

/** Copy validated repeated-run artifacts while retaining grouping and exact manifest names.
 * @param {string} directory - Explicit private history directory.
 * @param {SeriesResult} series - Completed or interrupted series evidence.
 * @param {string} sourceDirectory - Directory containing referenced attempt artifacts.
 * @returns {Promise<readonly HistoryEntry[]>} Stable references for saved attempts.
 */
export const saveHistorySeries = async (
  directory: string,
  series: SeriesResult,
  sourceDirectory: string,
): Promise<readonly HistoryEntry[]> => {
  await prepareHistoryDirectory(directory);
  const root = await openStoreDirectory(directory);
  const entries = await archiveHistorySeries(root, series, sourceDirectory);
  await addCatalogEntries(root, entries);
  return entries;
};

/** Import an existing run, observation, series manifest, or complete timeline into private history.
 * @param {string} directory - Explicit private history directory.
 * @param {string} file - Existing saved artifact to validate and copy.
 * @returns {Promise<readonly HistoryEntry[]>} Imported measurements without modifying their source.
 */
export const importHistoryArtifact = async (
  directory: string,
  file: string,
): Promise<readonly HistoryEntry[]> => {
  if (typeof file !== 'string' || !file || file.includes('\0'))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History import requires a nonempty artifact path.',
    );
  if (await isTimelineFile(file))
    return [await saveHistoryResult(directory, await validateTimeline(file), { timeline: file })];
  const result = await readSavedArtifact(file);
  return isSeriesResult(result)
    ? saveHistorySeries(directory, result, dirname(file))
    : [await saveHistoryResult(directory, result)];
};

/** Query transformed history with explicit filters, stable ordering, and bounded pagination.
 * @param {string} directory - Existing private history directory.
 * @param {HistoryQueryOptions} options - Exact filters and pagination.
 * @returns {Promise<readonly HistoryEntry[]>} Matching catalog evidence.
 */
export const listHistory = async (
  directory: string,
  options: HistoryQueryOptions = {},
): Promise<readonly HistoryEntry[]> => {
  normalizeHistoryQueryOptions(options);
  return queryHistoryEntries(await readCatalog(await openStoreDirectory(directory)), options);
};

const findEntry = async (directory: string, id: string): Promise<HistoryEntry> => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History ID must be a portable capture identifier.',
    );
  const entry = (await readCatalog(directory)).find((item) => item.id === id);
  if (!entry) throw new RunChartError(ERROR_CODES.NOT_FOUND, 'History capture ID was not found.');
  return entry;
};

const readEntryResult = async (
  directory: string,
  entry: HistoryEntry,
): Promise<RunResult | ObservationResult> => {
  const path = await storePath(directory, entry.artifact);
  const json = await readStoreText(path);
  const result = parseMeasurement(json);
  if (artifactDigest(json) !== entry.sha256 || serializeMeasurement(result) !== json)
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'History capture has changed since it was indexed.',
      { path },
    );
  const projected = projectHistoryEntry(result, entry);
  if (HISTORY_COLUMNS.some((column) => projected[column] !== entry[column]))
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'History catalog differs from its original capture; rebuild the catalog.',
      { path },
    );
  return result;
};

/** Load original validated measurement evidence by history ID.
 * @param {string} directory - Existing private history directory.
 * @param {string} id - Stable capture identifier.
 * @returns {Promise<RunResult | ObservationResult>} Verified immutable measurement.
 */
export const readHistoryResult = async (
  directory: string,
  id: string,
): Promise<RunResult | ObservationResult> => {
  const root = await openStoreDirectory(directory);
  return readEntryResult(root, await findEntry(root, id));
};

/** Resolve a verified capture for existing offline show and comparison operations.
 * @param {string} directory - Existing private history directory.
 * @param {string} id - Stable capture identifier.
 * @param {{ timeline?: boolean }} options - Request its complete timeline when available.
 * @returns {Promise<string>} Verified managed artifact path.
 */
export const resolveHistoryArtifact = async (
  directory: string,
  id: string,
  options: { timeline?: boolean } = {},
): Promise<string> => {
  const root = await openStoreDirectory(directory);
  const entry = await findEntry(root, id);
  const result = await readEntryResult(root, entry);
  if (!options.timeline) return storePath(root, entry.artifact);
  if (entry.timeline === null)
    throw new RunChartError(ERROR_CODES.NOT_FOUND, 'History capture has no complete timeline.');
  const path = await storePath(root, entry.timeline);
  if (serializeResult(await validateTimeline(path)) !== serializeMeasurement(result))
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'History timeline differs from its original capture.',
      { path },
    );
  return path;
};

/** Rewrite derived CSV from original captures, preserving the prior catalog as a private backup.
 * @param {string} directory - Existing private history directory.
 * @returns {Promise<readonly HistoryEntry[]>} Regenerated evidence with stable IDs.
 */
export const rebuildHistory = async (directory: string): Promise<readonly HistoryEntry[]> => {
  const root = await openStoreDirectory(directory);
  return withCatalogLock(root, async () => {
    const entries = await scanHistoryArchive(root);
    const catalog = await encodeHistoryCatalog(entries);
    const previous = await storePath(root, 'runs.csv');
    if (await historyPathExists(previous))
      await replaceCatalog(root, await readStoreBytes(previous), 'runs.previous.csv');
    await replaceCatalog(root, catalog);
    return entries;
  });
};

import { lstat, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import type { HistoryEntry } from '@model/history';
import type { SeriesAttempt, SeriesResult } from '@model/series';
import { RunChartError } from '@services/errors';
import { observedCpuMs } from '@services/reporting/summary';
import { isObservationResult } from '@services/serialization/saved';
import { parseSeries, serializeSeries } from '@services/series/serialize';
import { seriesAttemptFile } from '@services/series/validate';

import {
  artifactDigest,
  parseMeasurement,
  publishArchiveText,
  serializeMeasurement,
} from './archive';
import {
  historyErrorCode,
  historyIoError,
  openStoreDirectory,
  prepareStoreDirectory,
  readStoreText,
  storePath,
  syncHistoryDirectory,
} from './filesystem';
import { projectHistoryEntry } from './projection';

const invalidSeries = (message: string, path?: string): RunChartError =>
  new RunChartError(ERROR_CODES.INVALID_RESULT, message, { path });

const verifyAttempt = (
  result: RunResult,
  attempt: SeriesAttempt,
  series: SeriesResult,
  path: string,
): void => {
  const evidence: SeriesAttempt = {
    ...attempt,
    durationMs: result.durationMs,
    observedCpuMs: observedCpuMs(result),
    maxObservedRssBytes: result.summary.maxObservedRssBytes,
    cpuQuality: result.measurement.cpuQuality,
    rssQuality: result.measurement.rssQuality,
    cpuCoverageRatio: result.summary.cpuCoverageRatio,
    rssCoverageRatio:
      result.summary.rssAverage === undefined
        ? null
        : result.durationMs === 0
          ? 0
          : result.summary.rssAverage.coveredMs / result.durationMs,
    termination: result.termination,
  };
  if (
    result.commandLabel !== series.commandLabel ||
    result.toolVersion !== series.toolVersion ||
    !isDeepStrictEqual(evidence, attempt)
  )
    throw invalidSeries('Series attempt does not match its manifest evidence.', path);
};

const collectEntries = async (
  series: SeriesResult,
  seriesId: string,
  source: string,
  destination?: string,
): Promise<readonly HistoryEntry[]> => {
  const entries: HistoryEntry[] = [];
  for (const attempt of series.attempts) {
    if (attempt.file === null) continue;
    const filename = seriesAttemptFile(attempt.phase, attempt.index);
    const path = await storePath(source, filename);
    const original = await readStoreText(path);
    const result = parseMeasurement(original);
    if (isObservationResult(result))
      throw invalidSeries('Series attempts must contain owned command runs.', path);
    verifyAttempt(result, attempt, series, path);
    const json = serializeMeasurement(result);
    if (destination === undefined && original !== json)
      throw invalidSeries('Archived series attempts must contain canonical JSON.', path);
    if (destination !== undefined) await publishArchiveText(join(destination, filename), json);
    entries.push(
      projectHistoryEntry(result, {
        id: `${seriesId}-${attempt.phase}-${String(attempt.index).padStart(4, '0')}`,
        artifact: `series/${seriesId}/${filename}`,
        sha256: artifactDigest(json),
        seriesId,
        phase: attempt.phase,
        attempt: attempt.index,
      }),
    );
  }
  return entries;
};

const verifyLayout = async (directory: string, series: SeriesResult): Promise<void> => {
  const expected = [
    'series.json',
    ...series.attempts.flatMap(({ file }) => (file === null ? [] : [file])),
  ].sort();
  const actual = (await readdir(directory)).sort();
  if (actual.length !== expected.length || actual.some((file, index) => file !== expected[index]))
    throw invalidSeries(
      'Archived series must contain exactly its manifest and saved attempts.',
      directory,
    );
};

/** Validate one managed series and project stable catalog identities without modifying files.
 * @param {string} directory - Canonical private history directory.
 * @param {string} seriesId - Content-derived managed series directory name.
 * @returns {Promise<readonly HistoryEntry[]>} Validated entries in original attempt order.
 */
export const readArchivedSeries = async (
  directory: string,
  seriesId: string,
): Promise<readonly HistoryEntry[]> => {
  if (!/^series-[a-f0-9]{64}$/.test(seriesId))
    throw invalidSeries('History series ID must identify a managed series archive.');
  try {
    const root = await openStoreDirectory(directory);
    await openStoreDirectory(await storePath(root, 'series'));
    const archived = await openStoreDirectory(await storePath(root, `series/${seriesId}`));
    const manifest = await readStoreText(join(archived, 'series.json'));
    const series = parseSeries(manifest);
    const canonical = serializeSeries(series);
    if (canonical !== manifest || `series-${artifactDigest(canonical)}` !== seriesId)
      throw invalidSeries(
        'Archived series manifest does not match its content-derived ID.',
        archived,
      );
    await verifyLayout(archived, series);
    return await collectEntries(series, seriesId, archived);
  } catch (cause) {
    throw historyIoError('Cannot read archived history series.', directory, cause);
  }
};

const archiveExists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (cause) {
    if (historyErrorCode(cause) === 'ENOENT') return false;
    throw cause;
  }
};

const reuseArchive = async (
  directory: string,
  seriesId: string,
  entries: readonly HistoryEntry[],
): Promise<void> => {
  if (!isDeepStrictEqual(await readArchivedSeries(directory, seriesId), entries))
    throw invalidSeries('Existing series archive differs from the imported captures.');
};

const publishDirectory = async (
  directory: string,
  seriesId: string,
  temporary: string,
  entries: readonly HistoryEntry[],
): Promise<void> => {
  const destination = await storePath(directory, `series/${seriesId}`);
  if (await archiveExists(destination)) {
    await reuseArchive(directory, seriesId, entries);
    return;
  }
  try {
    await rename(temporary, destination);
  } catch (cause) {
    if (!['EEXIST', 'ENOTEMPTY'].includes(historyErrorCode(cause) ?? '')) throw cause;
    await reuseArchive(directory, seriesId, entries);
  }
  await syncHistoryDirectory(await storePath(directory, 'series'));
};

/** Archive validated series attempts in a private complete directory before catalog publication.
 * @param {string} directory - Canonical private history directory.
 * @param {SeriesResult} input - Manifest describing saved and unsaved attempts.
 * @param {string} sourceDirectory - Explicit directory containing original attempt files.
 * @returns {Promise<readonly HistoryEntry[]>} Archived entries ready for catalog publication.
 */
export const archiveHistorySeries = async (
  directory: string,
  input: SeriesResult,
  sourceDirectory: string,
): Promise<readonly HistoryEntry[]> => {
  const manifest = serializeSeries(input);
  const series = parseSeries(manifest);
  const seriesId = `series-${artifactDigest(manifest)}`;
  let temporary: string | undefined;
  try {
    const source = await realpath(sourceDirectory);
    if (!(await lstat(source)).isDirectory())
      throw historyIoError('Series source must be a directory.', sourceDirectory);
    const root = await openStoreDirectory(directory);
    const parent = await prepareStoreDirectory(await storePath(root, 'series'));
    temporary = await mkdtemp(join(parent, `.${seriesId}-`));
    const entries = await collectEntries(series, seriesId, source, temporary);
    await publishArchiveText(join(temporary, 'series.json'), manifest);
    await syncHistoryDirectory(temporary);
    await publishDirectory(root, seriesId, temporary, entries);
    return entries;
  } catch (cause) {
    throw historyIoError('Cannot archive history series.', sourceDirectory, cause);
  } finally {
    if (temporary !== undefined) await rm(temporary, { recursive: true, force: true });
  }
};

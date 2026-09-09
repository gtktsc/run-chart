import { lstat, opendir } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import type { HistoryEntry } from '@model/history';
import { RunChartError } from '@services/errors';
import { isObservationResult } from '@services/serialization/saved';
import { serializeResult } from '@services/serialization/serialize';
import { validateTimeline } from '@services/timeline/read';

import { artifactDigest, parseMeasurement, serializeMeasurement } from './archive';
import { MAX_HISTORY_ENTRIES } from './codec';
import { historyErrorCode, historyIoError, readStoreText, storePath } from './filesystem';
import { projectHistoryEntry } from './projection';
import { readArchivedSeries } from './series-archive';

/** Inspect an optional managed path without hiding errors other than absence.
 * @param {string} path - Already resolved managed artifact path.
 * @returns {Promise<boolean>} Whether the entry exists.
 */
export const historyPathExists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (cause) {
    if (historyErrorCode(cause) === 'ENOENT') return false;
    throw historyIoError('Cannot inspect history artifact.', path, cause);
  }
};

const readStandalone = async (directory: string, id: string): Promise<HistoryEntry | null> => {
  const artifact = `artifacts/${id}/result.json`;
  const path = await storePath(directory, artifact);
  if (!(await historyPathExists(path))) return null;
  const json = await readStoreText(path);
  const result = parseMeasurement(json);
  const sha256 = artifactDigest(json);
  const expectedId = `${isObservationResult(result) ? 'observation' : 'run'}-${sha256}`;
  if (id !== expectedId || serializeMeasurement(result) !== json)
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'Archived capture does not match its history ID.',
      { path },
    );
  const timelineReference = `artifacts/${id}/timeline.ndjson`;
  const timelinePath = await storePath(directory, timelineReference);
  const hasTimeline = await historyPathExists(timelinePath);
  if (
    hasTimeline &&
    (isObservationResult(result) || serializeResult(await validateTimeline(timelinePath)) !== json)
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_RESULT,
      'Archived timeline does not match its history capture.',
      { path: timelinePath },
    );
  return projectHistoryEntry(result, {
    id,
    artifact,
    sha256,
    timeline: hasTimeline ? timelineReference : null,
  });
};

const scanGroup = async (
  directory: string,
  group: 'artifacts' | 'series',
  entries: HistoryEntry[],
): Promise<void> => {
  const path = await storePath(directory, group);
  if (!(await historyPathExists(path))) return;
  const children = await opendir(path);
  for await (const child of children) {
    if (child.name.startsWith('.')) continue;
    if (!child.isDirectory() || child.isSymbolicLink())
      throw new RunChartError(
        ERROR_CODES.INVALID_RESULT,
        'History archive contains an unexpected path.',
        { path },
      );
    const pattern =
      group === 'artifacts' ? /^(run|observation)-[a-f0-9]{64}$/ : /^series-[a-f0-9]{64}$/;
    if (!pattern.test(child.name))
      throw new RunChartError(
        ERROR_CODES.SCHEMA_VERSION,
        'History archive contains an unsupported identity.',
        { path },
      );
    if (group === 'artifacts') {
      const entry = await readStandalone(directory, child.name);
      if (entry) entries.push(entry);
    } else entries.push(...(await readArchivedSeries(directory, child.name)));
    if (entries.length > MAX_HISTORY_ENTRIES)
      throw new RunChartError(
        ERROR_CODES.FILE_TOO_LARGE,
        'History archive exceeds 100000 entries.',
      );
  }
};

/** Reconstruct stable catalog projections from complete private captures.
 * @param {string} directory - Canonical private history directory.
 * @returns {Promise<readonly HistoryEntry[]>} Complete regenerated entries in stable ID order.
 */
export const scanHistoryArchive = async (directory: string): Promise<readonly HistoryEntry[]> => {
  const entries: HistoryEntry[] = [];
  await scanGroup(directory, 'artifacts', entries);
  await scanGroup(directory, 'series', entries);
  return entries.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
};

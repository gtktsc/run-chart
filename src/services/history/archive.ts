import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import type { HistoryEntry } from '@model/history';
import type { ObservationResult } from '@model/observation';
import { RunChartError } from '@services/errors';
import { prepareTextFile } from '@services/serialization/files';
import {
  parseObservationResult,
  serializeObservationResult,
} from '@services/serialization/observation';
import { parseResult } from '@services/serialization/parse';
import { isObservationResult } from '@services/serialization/saved';
import { serializeResult } from '@services/serialization/serialize';
import { validateTimeline } from '@services/timeline/read';

import {
  historyErrorCode,
  historyIoError,
  prepareStoreDirectory,
  readStoreText,
  removeHistoryFile,
  storePath,
  syncHistoryDirectory,
} from './filesystem';
import { projectHistoryEntry } from './projection';

/** Hash canonical public artifact text for stable identities and content verification.
 * @param {string} text - Canonical artifact text.
 * @returns {string} Lowercase SHA-256 digest.
 */
export const artifactDigest = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** Serialize only validated public measurement fields.
 * @param {RunResult | ObservationResult} result - Run or non-owning observation.
 * @returns {string} Canonical JSON capture.
 */
export const serializeMeasurement = (result: RunResult | ObservationResult): string =>
  result && typeof result === 'object' && 'kind' in result && result.kind === 'observation'
    ? serializeObservationResult(result)
    : serializeResult(result as RunResult);

/** Decode an archived measurement without following external references.
 * @param {string} json - Complete bounded JSON capture.
 * @returns {RunResult | ObservationResult} Validated canonical measurement.
 */
export const parseMeasurement = (json: string): RunResult | ObservationResult => {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (cause) {
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'History artifact must be valid JSON.', {
      cause,
    });
  }
  return value && typeof value === 'object' && 'kind' in value && value.kind === 'observation'
    ? parseObservationResult(json)
    : parseResult(json);
};

/** Publish canonical JSON once; a repeated import must match the existing bytes.
 * @param {string} path - Private destination filename.
 * @param {string} json - Canonical artifact text.
 * @returns {Promise<void>} Completion after publication or verified idempotent reuse.
 */
export const publishArchiveText = async (path: string, json: string): Promise<void> => {
  try {
    const output = await prepareTextFile(path);
    try {
      await output.publish(json);
    } finally {
      await output.dispose();
    }
    await syncHistoryDirectory(dirname(path));
  } catch (cause) {
    if (!(cause instanceof RunChartError) || cause.code !== ERROR_CODES.FILE_EXISTS) throw cause;
    if ((await readStoreText(path)) !== json)
      throw new RunChartError(
        ERROR_CODES.INVALID_RESULT,
        'Existing history artifact differs from the imported capture.',
        { path },
      );
  }
};

const timelineDigest = async (path: string): Promise<string> => {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile())
      throw historyIoError('History timeline must be a regular file.', path);
    const digest = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      digest.update(buffer.subarray(0, bytesRead));
    }
    return digest.digest('hex');
  } finally {
    await file.close();
  }
};

const copyTimeline = async (source: string, temporary: string): Promise<string> => {
  const input = await open(
    source,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = await input.stat({ bigint: true });
    if (!before.isFile()) throw historyIoError('Timeline input must be a regular file.', source);
    const output = await open(temporary, 'wx', 0o600);
    try {
      const buffer = Buffer.allocUnsafe(64 * 1024);
      const digest = createHash('sha256');
      let copied = 0n;
      while (copied < before.size) {
        const length = Number(
          before.size - copied > BigInt(buffer.length)
            ? BigInt(buffer.length)
            : before.size - copied,
        );
        const { bytesRead } = await input.read(buffer, 0, length, null);
        if (!bytesRead) break;
        await output.writeFile(buffer.subarray(0, bytesRead));
        digest.update(buffer.subarray(0, bytesRead));
        copied += BigInt(bytesRead);
      }
      const after = await input.stat({ bigint: true });
      if (
        copied !== before.size ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        throw new RunChartError(
          ERROR_CODES.INVALID_RESULT,
          'Timeline changed while being archived.',
          { path: source },
        );
      await output.sync();
      return digest.digest('hex');
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
};

/** Copy and fully validate a complete timeline before publishing its private archive.
 * @param {string} source - Explicit source timeline.
 * @param {string} destination - Private complete timeline path.
 * @param {string} expected - Canonical JSON of the corresponding run.
 * @returns {Promise<void>} Completion after validated, no-clobber publication.
 */
export const archiveTimeline = async (
  source: string,
  destination: string,
  expected: string,
): Promise<void> => {
  const temporary = join(dirname(destination), `.timeline-${randomUUID()}.tmp`);
  try {
    const digest = await copyTimeline(source, temporary);
    if (serializeResult(await validateTimeline(temporary)) !== expected)
      throw new RunChartError(
        ERROR_CODES.INVALID_RESULT,
        'Timeline does not match this history capture.',
      );
    try {
      await link(temporary, destination);
      await syncHistoryDirectory(dirname(destination));
    } catch (cause) {
      if (historyErrorCode(cause) !== 'EEXIST') throw cause;
      if (
        (await lstat(destination)).isSymbolicLink() ||
        serializeResult(await validateTimeline(destination)) !== expected ||
        (await timelineDigest(destination)) !== digest
      )
        throw new RunChartError(
          ERROR_CODES.INVALID_RESULT,
          'Existing history timeline differs from the imported recording; it was not overwritten.',
        );
    }
  } catch (cause) {
    throw historyIoError('Cannot archive complete history timeline.', source, cause);
  } finally {
    await removeHistoryFile(temporary);
  }
};

/** Archive one independent measurement under a stable content-derived ID.
 * @param {string} directory - Canonical private history directory.
 * @param {RunResult | ObservationResult} input - Measurement to validate and archive.
 * @param {string} timeline - Optional complete timeline to retain.
 * @returns {Promise<HistoryEntry>} Reference ready for catalog publication.
 */
export const archiveMeasurement = async (
  directory: string,
  input: RunResult | ObservationResult,
  timeline?: string,
): Promise<HistoryEntry> => {
  const json = serializeMeasurement(input);
  const result = parseMeasurement(json);
  if (timeline !== undefined && isObservationResult(result))
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Observation history cannot contain an owned-run timeline.',
    );
  const sha256 = artifactDigest(json);
  const id = `${isObservationResult(result) ? 'observation' : 'run'}-${sha256}`;
  const reference = `artifacts/${id}/result.json`;
  await prepareStoreDirectory(await storePath(directory, `artifacts/${id}`));
  const path = await storePath(directory, reference);
  await publishArchiveText(path, json);
  const timelineReference = timeline === undefined ? null : `artifacts/${id}/timeline.ndjson`;
  if (timelineReference !== null) {
    await archiveTimeline(timeline!, await storePath(directory, timelineReference), json);
  }
  await syncHistoryDirectory(await storePath(directory, 'artifacts'));
  return projectHistoryEntry(result, {
    id,
    artifact: reference,
    sha256,
    timeline: timelineReference,
  });
};

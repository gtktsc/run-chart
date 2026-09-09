import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import type { HistoryEntry } from '@model/history';
import { RunChartError } from '@services/errors';
import {
  boolean,
  integer,
  invalid,
  number,
  quality,
  record,
  text,
} from '@services/validation/result-values';

import { loadHistoryCsv } from './csv';

import type { HistoryColumn, HistoryFieldKind, HistoryScalar } from './types';

const fields = {
  schemaVersion: 'number',
  id: 'text',
  kind: 'text',
  artifact: 'text',
  sha256: 'text',
  timeline: 'nullableText',
  commandLabel: 'text',
  startedAt: 'text',
  toolVersion: 'text',
  platform: 'text',
  arch: 'text',
  nodeVersion: 'text',
  backend: 'text',
  durationMs: 'number',
  observedCpuMs: 'nullableNumber',
  averageCpuPercent: 'nullableNumber',
  maxCpuPercent: 'nullableNumber',
  averageRssBytes: 'nullableNumber',
  maxObservedRssBytes: 'nullableNumber',
  cpuQuality: 'text',
  rssQuality: 'text',
  cpuCoverageRatio: 'number',
  rssCoverageRatio: 'nullableNumber',
  exitCode: 'nullableNumber',
  signal: 'nullableText',
  timedOut: 'nullableBoolean',
  interrupted: 'boolean',
  observationReason: 'nullableText',
  samplesCollected: 'number',
  samplesRetained: 'number',
  samplesDropped: 'number',
  seriesId: 'nullableText',
  phase: 'nullableText',
  attempt: 'nullableNumber',
} as const satisfies Record<HistoryColumn, HistoryFieldKind>;

/** Exact version-one header order; persisted catalogs never infer columns. */
export const HISTORY_COLUMNS: readonly HistoryColumn[] = Object.freeze(
  Object.keys(fields) as HistoryColumn[],
);

/** Maximum number of entries accepted by bounded catalog operations. */
export const MAX_HISTORY_ENTRIES = 100_000;

const observationReasons: readonly NonNullable<HistoryEntry['observationReason']>[] = [
  'duration-elapsed',
  'requested-stop',
  'target-exited',
  'identity-changed',
  'target-unavailable',
];

const validateScalar = (value: unknown, column: HistoryColumn): HistoryScalar => {
  const field = fields[column];
  const path = `history.${column}`;
  if (value === null && field.startsWith('nullable')) return null;
  if (field === 'text' || field === 'nullableText') return text(value, path, 4096);
  if (field === 'boolean' || field === 'nullableBoolean') return boolean(value, path);
  return number(value, path, Number.MAX_VALUE);
};

const validateIdentity = (entry: HistoryEntry): void => {
  for (const column of ['id', 'seriesId'] as const) {
    const value = entry[column];
    if (value !== null && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value))
      invalid(`history.${column}`, 'must be a portable identifier of at most 128 characters');
  }
  if (!/^[a-f0-9]{64}$/.test(entry.sha256))
    invalid('history.sha256', 'must be a lowercase SHA-256 digest');
  for (const column of ['artifact', 'timeline'] as const) {
    const value = entry[column];
    if (value === null) continue;
    if (
      value.includes('\\') ||
      value.includes('\0') ||
      value.includes(':') ||
      value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
    )
      invalid(`history.${column}`, 'must be a canonical relative artifact path');
  }
};

const validateEnums = (entry: HistoryEntry): void => {
  if (entry.kind !== 'run' && entry.kind !== 'observation')
    invalid('history.kind', 'must be run or observation');
  if (entry.backend !== 'linux-proc' && entry.backend !== 'darwin-ps')
    invalid('history.backend', 'must be a supported measurement backend');
  quality(entry.cpuQuality, 'history.cpuQuality');
  quality(entry.rssQuality, 'history.rssQuality');
  if (entry.phase !== null && entry.phase !== 'warmup' && entry.phase !== 'measured')
    invalid('history.phase', 'must be warmup, measured or null');
  if (entry.observationReason !== null && !observationReasons.includes(entry.observationReason))
    invalid('history.observationReason', 'must be a supported observation stop reason');
};

const validateCounts = (entry: HistoryEntry): void => {
  for (const column of ['samplesCollected', 'samplesRetained', 'samplesDropped'] as const)
    integer(entry[column], `history.${column}`);
  if (entry.samplesCollected !== entry.samplesRetained + entry.samplesDropped)
    invalid('history.samplesCollected', 'must equal retained plus dropped samples');
  if (entry.exitCode !== null) integer(entry.exitCode, 'history.exitCode', 0, 255);
  if (entry.attempt !== null) integer(entry.attempt, 'history.attempt', 1);
  number(entry.cpuCoverageRatio, 'history.cpuCoverageRatio', 1);
  if (entry.rssCoverageRatio !== null)
    number(entry.rssCoverageRatio, 'history.rssCoverageRatio', 1);
  const series = [entry.seriesId, entry.phase, entry.attempt];
  if (series.some((value) => value !== null) && series.some((value) => value === null))
    invalid('history.seriesId', 'requires phase and attempt together');
};

const validateOutcome = (entry: HistoryEntry): void => {
  if (entry.kind === 'observation') {
    if (entry.exitCode !== null || entry.signal !== null || entry.timedOut !== null)
      invalid('history.kind', 'observations cannot record target termination');
    if (entry.observationReason === null)
      invalid('history.observationReason', 'is required for observations');
    if (entry.interrupted !== (entry.observationReason === 'requested-stop'))
      invalid('history.interrupted', 'must match the observation stop reason');
    return;
  }
  if (entry.observationReason !== null)
    invalid('history.observationReason', 'must be null for an owned command');
  if ((entry.exitCode === null) === (entry.signal === null))
    invalid('history.exitCode', 'requires exactly one exit code or signal');
  if (entry.signal !== null && !/^SIG[A-Z0-9]+$/.test(entry.signal))
    invalid('history.signal', 'must be a signal name');
  if (entry.timedOut && !entry.interrupted)
    invalid('history.timedOut', 'requires an interrupted command');
};

/** Validate one complete flat entry before persistence or after parsing untrusted CSV.
 * @param {unknown} value - Candidate catalog entry.
 * @returns {HistoryEntry} Validated independent entry with only known fields.
 */
export const validateHistoryEntry = (value: unknown): HistoryEntry => {
  const input = record(value, 'history');
  if (input.schemaVersion !== 1)
    throw new RunChartError(ERROR_CODES.SCHEMA_VERSION, 'Unsupported history schemaVersion');
  if (Object.keys(input).length !== HISTORY_COLUMNS.length)
    invalid('history', 'must contain exactly the version-one fields');
  const entry = Object.fromEntries(
    HISTORY_COLUMNS.map((column) => [column, validateScalar(input[column], column)]),
  ) as HistoryEntry;
  validateIdentity(entry);
  validateEnums(entry);
  validateCounts(entry);
  validateOutcome(entry);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.startedAt) ||
    !Number.isFinite(Date.parse(entry.startedAt)) ||
    new Date(entry.startedAt).toISOString() !== entry.startedAt
  )
    invalid('history.startedAt', 'must be a valid UTC ISO timestamp');
  return entry;
};

const encodeCell = (entry: HistoryEntry, column: HistoryColumn): string => {
  const value = entry[column];
  if (fields[column] === 'text' || fields[column] === 'nullableText') return JSON.stringify(value);
  return value === null ? '' : String(value);
};

/** Encode one validated entry using canonical text, number and null cells.
 * @param {HistoryEntry} entry - Validated catalog entry.
 * @returns {readonly string[]} Lossless cells in the versioned header order.
 */
export const historyEntryCells = (entry: HistoryEntry): readonly string[] =>
  HISTORY_COLUMNS.map((column) => encodeCell(entry, column));

const decodeCell = (value: string, column: HistoryColumn): HistoryScalar => {
  const field = fields[column];
  if (field === 'text' || field === 'nullableText') {
    const decoded: unknown = JSON.parse(value);
    if (JSON.stringify(decoded) !== value)
      invalid(`history.${column}`, 'must use canonical JSON text encoding');
    return validateScalar(decoded, column);
  }
  if (value === '' && field.startsWith('nullable')) return null;
  if (field === 'boolean' || field === 'nullableBoolean') {
    if (value !== 'true' && value !== 'false')
      invalid(`history.${column}`, 'must be true or false');
    return value === 'true';
  }
  if (value === '' || String(Number(value)) !== value)
    invalid(`history.${column}`, 'must be a canonical number');
  return number(Number(value), `history.${column}`, Number.MAX_VALUE);
};

/** Validate catalog size and uniqueness before accepting or rewriting entries.
 * @param {readonly HistoryEntry[]} entries - Complete catalog or export selection.
 * @returns {readonly HistoryEntry[]} Independent validated entries.
 */
export const validateHistoryEntries = (
  entries: readonly HistoryEntry[],
): readonly HistoryEntry[] => {
  if (!Array.isArray(entries) || entries.length > MAX_HISTORY_ENTRIES)
    invalid('history', `must contain at most ${MAX_HISTORY_ENTRIES} entries`);
  const ids = new Set<string>();
  return entries.map((value) => {
    const entry = validateHistoryEntry(value);
    if (ids.has(entry.id)) invalid('history.id', 'must be unique within the catalog');
    ids.add(entry.id);
    return entry;
  });
};

/** Serialize a canonical versioned CSV catalog without losing text or unavailable values.
 * @param {readonly HistoryEntry[]} entries - Validated saved-result projections.
 * @returns {Promise<string>} Canonical UTF-8 CSV text with an explicit header.
 */
export const encodeHistoryCatalog = async (entries: readonly HistoryEntry[]): Promise<string> => {
  const validated = validateHistoryEntries(entries);
  const { stringifyCsv } = await loadHistoryCsv();
  const output = stringifyCsv([HISTORY_COLUMNS, ...validated.map(historyEntryCells)]);
  if (Buffer.byteLength(output, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'History catalog exceeds 64 MiB');
  return output;
};

/** Read only canonical catalogs with known headers, exact row widths and unique IDs.
 * @param {string} source - Complete persisted CSV text.
 * @returns {Promise<readonly HistoryEntry[]>} Validated catalog entries.
 */
export const decodeHistoryCatalog = async (source: string): Promise<readonly HistoryEntry[]> => {
  if (typeof source !== 'string') invalid('history', 'must be CSV text');
  if (Buffer.byteLength(source, 'utf8') > MAX_JSON_BYTES)
    throw new RunChartError(ERROR_CODES.FILE_TOO_LARGE, 'History catalog exceeds 64 MiB');
  try {
    const { parseCsv, stringifyCsv } = await loadHistoryCsv();
    const [headers, ...rows] = parseCsv(source, {
      delimiter: ',',
      sniffLimit: 0,
      maxFieldSize: 32_768,
    });
    if (
      headers?.length !== HISTORY_COLUMNS.length ||
      headers.some((column, index) => column !== HISTORY_COLUMNS[index])
    )
      invalid('history.headers', 'must exactly match the version-one catalog columns');
    if (rows.length > MAX_HISTORY_ENTRIES)
      invalid('history', `must contain at most ${MAX_HISTORY_ENTRIES} entries`);
    if (stringifyCsv([headers!, ...rows]) !== source)
      invalid('history', 'must use canonical CSV quoting and record boundaries');
    const entries = rows.map((row, index) => {
      if (row.length !== HISTORY_COLUMNS.length)
        invalid(`history.rows[${index}]`, 'must contain every catalog column');
      return Object.fromEntries(
        HISTORY_COLUMNS.map((column, position) => [column, decodeCell(row[position]!, column)]),
      ) as HistoryEntry;
    });
    return validateHistoryEntries(entries);
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(ERROR_CODES.INVALID_RESULT, 'Cannot decode history catalog CSV', {
      cause,
    });
  }
};

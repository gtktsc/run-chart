import { ERROR_CODES } from '@constants';
import type { HistoryEntry, HistoryQueryOptions } from '@model/history';
import { RunChartError } from '@services/errors';

import { MAX_HISTORY_ENTRIES, validateHistoryEntries } from './codec';
import { loadHistoryCsv } from './csv';

import type { NormalizedHistoryQueryOptions } from './types';

/** Sortable evidence columns; missing measurements always sort last. */
export const HISTORY_SORT_COLUMNS = [
  'startedAt',
  'durationMs',
  'averageCpuPercent',
  'maxObservedRssBytes',
] as const;

const badQuery = (path: string, requirement: string): never => {
  throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, `history.${path} ${requirement}`, { path });
};

const dateValue = (value: unknown, path: string): number => {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
  )
    return badQuery(path, 'must be an ISO date or timestamp with a timezone');
  const timestamp = Date.parse(value);
  const midnight = Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (
    !Number.isFinite(timestamp) ||
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    return badQuery(path, 'must identify a valid calendar date');
  return timestamp;
};

const pageValue = (value: unknown, path: string, fallback: number): number => {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > MAX_HISTORY_ENTRIES)
    return badQuery(path, `must be an integer between 0 and ${MAX_HISTORY_ENTRIES}`);
  return value as number;
};

const validateFilters = (options: HistoryQueryOptions): void => {
  if (options === null || typeof options !== 'object' || Array.isArray(options))
    badQuery('options', 'must be an object');
  if (options.label !== undefined && typeof options.label !== 'string')
    badQuery('label', 'must be text');
  if (options.kind !== undefined && options.kind !== 'run' && options.kind !== 'observation')
    badQuery('kind', 'must be run or observation');
  if (options.phase !== undefined && options.phase !== 'warmup' && options.phase !== 'measured')
    badQuery('phase', 'must be warmup or measured');
  if (options.descending !== undefined && typeof options.descending !== 'boolean')
    badQuery('descending', 'must be boolean');
};

/** Validate filters before any filesystem access and supply explicit query defaults.
 * @param {HistoryQueryOptions} options - Exact filters, inclusive dates and pagination.
 * @returns {NormalizedHistoryQueryOptions} Validated options with ordering and pagination.
 */
export const normalizeHistoryQueryOptions = (
  options: HistoryQueryOptions = {},
): NormalizedHistoryQueryOptions => {
  validateFilters(options);
  const sortBy = options.sortBy ?? 'startedAt';
  if (!HISTORY_SORT_COLUMNS.includes(sortBy)) badQuery('sortBy', 'must be a supported column');
  const since = options.since === undefined ? undefined : dateValue(options.since, 'since');
  const until = options.until === undefined ? undefined : dateValue(options.until, 'until');
  if (since !== undefined && until !== undefined && since > until)
    badQuery('until', 'must not precede since');
  return {
    ...options,
    sortBy,
    descending: options.descending ?? true,
    limit: pageValue(options.limit, 'limit', 100),
    offset: pageValue(options.offset, 'offset', 0),
  };
};

const matches = (entry: HistoryEntry, options: NormalizedHistoryQueryOptions): boolean =>
  (options.label === undefined || entry.commandLabel === options.label) &&
  (options.kind === undefined || entry.kind === options.kind) &&
  (options.phase === undefined || entry.phase === options.phase) &&
  (options.since === undefined || Date.parse(entry.startedAt) >= Date.parse(options.since)) &&
  (options.until === undefined || Date.parse(entry.startedAt) <= Date.parse(options.until));

/** Filter and stably order saved evidence without treating missing metrics as zero.
 * @param {readonly HistoryEntry[]} entries - Complete validated catalog.
 * @param {HistoryQueryOptions} options - Filters, sort order and bounded pagination.
 * @returns {Promise<readonly HistoryEntry[]>} Selected entries in presentation order.
 */
export const queryHistoryEntries = async (
  entries: readonly HistoryEntry[],
  options: HistoryQueryOptions = {},
): Promise<readonly HistoryEntry[]> => {
  const normalized = normalizeHistoryQueryOptions(options);
  const validated = validateHistoryEntries(entries);
  const { filterRows, sortRows } = await loadHistoryCsv();
  const table = {
    headers: ['position', 'value'],
    rows: validated.map((entry, position) => {
      const value = entry[normalized.sortBy];
      return [
        String(position),
        value === null ? '' : String(typeof value === 'string' ? Date.parse(value) : value),
      ];
    }),
  };
  const selected = filterRows(table, (row) => matches(validated[Number(row[0])]!, normalized));
  const available = filterRows(selected, (row) => row[1] !== '');
  const unavailable = filterRows(selected, (row) => row[1] === '');
  const ordered = sortRows(available, {
    column: 'value',
    numeric: true,
    direction: normalized.descending ? 'descending' : 'ascending',
  });
  return [...ordered.rows, ...unavailable.rows]
    .slice(normalized.offset, normalized.offset + normalized.limit)
    .map((row) => validated[Number(row[0])]!);
};

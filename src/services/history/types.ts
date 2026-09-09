import type { HistoryEntry, HistoryQueryOptions } from '@model/history';

/** Encoding assigned to one column in the versioned catalog. */
export type HistoryFieldKind =
  'text' | 'nullableText' | 'number' | 'nullableNumber' | 'boolean' | 'nullableBoolean';

/** Column names shared by persistence, validation and explicit exports. */
export type HistoryColumn = keyof HistoryEntry;

/** Validated query with bounded pagination and explicit ordering. */
export type NormalizedHistoryQueryOptions = HistoryQueryOptions &
  Required<Pick<HistoryQueryOptions, 'sortBy' | 'descending' | 'limit' | 'offset'>>;

/** Canonical scalar value accepted by the flat catalog codec. */
export type HistoryScalar = string | number | boolean | null;

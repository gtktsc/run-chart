import { ERROR_CODES } from '@constants';
import { safeTerminalText } from '@helpers/terminal-text';
import { formatBytes, formatCpu, formatSeconds } from '@helpers/units';
import type { HistoryEntry } from '@model/history';
import { RunChartError } from '@services/errors';

import { HISTORY_COLUMNS, historyEntryCells, validateHistoryEntries } from './codec';
import { loadHistoryCsv } from './csv';

const status = (entry: HistoryEntry): string =>
  entry.kind === 'observation'
    ? (entry.observationReason ?? 'observation')
    : entry.timedOut
      ? 'timed out'
      : entry.signal !== null
        ? entry.signal
        : `exit ${entry.exitCode}`;

/** Render a compact, terminal-safe list while retaining quality and coverage context.
 * @param {readonly HistoryEntry[]} entries - Query results in presentation order.
 * @returns {string} Human-readable history with unavailable values shown explicitly.
 */
export const renderHistoryEntries = (entries: readonly HistoryEntry[]): string => {
  const validated = validateHistoryEntries(entries);
  if (validated.length === 0) return 'No saved history entries.\n';
  return `${validated
    .map(
      (entry) =>
        `${safeTerminalText(entry.id, 128)} | ${safeTerminalText(entry.startedAt, 64)} | ${entry.kind} | ${safeTerminalText(entry.commandLabel)}\n` +
        `  ${formatSeconds(entry.durationMs)} | CPU ${formatCpu(entry.averageCpuPercent)} (${entry.cpuQuality}, ${(entry.cpuCoverageRatio * 100).toFixed(1)}% coverage) | max RSS ${formatBytes(entry.maxObservedRssBytes)} (${entry.rssQuality}) | ${safeTerminalText(status(entry), 64)}\n` +
        `  samples ${entry.samplesRetained}/${entry.samplesCollected} retained; ${entry.samplesDropped} dropped${entry.seriesId === null ? '' : ` | ${safeTerminalText(entry.seriesId, 128)} ${entry.phase} ${entry.attempt}`}`,
    )
    .join('\n')}\n`;
};

/** Export explicit columns with JSON-encoded text cells and blank unavailable numbers.
 * @param {readonly HistoryEntry[]} entries - Query results in presentation order.
 * @param {readonly string[]} [columns] - Unique known fields in desired order.
 * @returns {Promise<string>} Header-first CSV suitable for further analysis.
 */
export const exportHistoryCsv = async (
  entries: readonly HistoryEntry[],
  columns: readonly string[] = HISTORY_COLUMNS,
): Promise<string> => {
  if (
    columns.length === 0 ||
    new Set(columns).size !== columns.length ||
    columns.some((column) => !HISTORY_COLUMNS.some((known) => known === column))
  )
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'History export columns must be unique known field names',
    );
  const validated = validateHistoryEntries(entries);
  const { selectColumns, stringifyCsv } = await loadHistoryCsv();
  const table = {
    headers: HISTORY_COLUMNS,
    rows: validated.map(historyEntryCells),
  };
  const selected = selectColumns(table, columns);
  return stringifyCsv([selected.headers, ...selected.rows]);
};

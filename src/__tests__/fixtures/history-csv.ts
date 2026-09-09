import type { CsvColumn, CsvRow, CsvTableData, SortCsvOptions } from 'simple-csv-tools';

const parser = jest.requireActual<{ parse: (source: string, options: object) => CsvRow[] }>(
  'csv-parse/sync',
);
const writer = jest.requireActual<{ stringify: (rows: readonly CsvRow[]) => string }>(
  'csv-stringify/sync',
);

/** CSV boundary test adapter; installed package behavior is covered by built integration tests. */
export const historyCsvTestModule = {
  loadHistoryCsv: async () => ({
    parseCsv: (source: string): CsvRow[] =>
      parser.parse(source, { relax_column_count: true, relax_quotes: true }),
    stringifyCsv: (rows: readonly CsvRow[]): string => writer.stringify(rows),
    filterRows: (
      table: CsvTableData,
      predicate: (row: CsvRow, index: number) => boolean,
    ): CsvTableData => ({ headers: table.headers, rows: table.rows.filter(predicate) }),
    sortRows: (table: CsvTableData, options: SortCsvOptions): CsvTableData => {
      const position = table.headers.indexOf(String(options.column));
      const direction = options.direction === 'descending' ? -1 : 1;
      return {
        headers: table.headers,
        rows: [...table.rows].sort(
          (left, right) => direction * (Number(left[position]) - Number(right[position])),
        ),
      };
    },
    selectColumns: (table: CsvTableData, columns: readonly CsvColumn[]): CsvTableData => {
      const positions = columns.map((column) => table.headers.indexOf(String(column)));
      return {
        headers: positions.map((position) => table.headers[position]!),
        rows: table.rows.map((row) => positions.map((position) => row[position]!)),
      };
    },
  }),
};

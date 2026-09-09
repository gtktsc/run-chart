import { ERROR_CODES } from '@constants';
import { historyCsvTestModule } from '@fixtures/history-csv';
import { reportResult } from '@fixtures/report-result';
import {
  decodeHistoryCatalog,
  encodeHistoryCatalog,
  HISTORY_COLUMNS,
  MAX_HISTORY_ENTRIES,
  validateHistoryEntry,
} from '@services/history/codec';
import { projectHistoryEntry } from '@services/history/projection';

jest.mock(
  '@services/history/csv',
  () => jest.requireActual('@fixtures/history-csv').historyCsvTestModule,
);

const entry = () =>
  projectHistoryEntry(reportResult(), {
    id: 'run-1',
    artifact: 'artifacts/run-1/result.json',
    sha256: 'a'.repeat(64),
  });

describe('history catalog codec', () => {
  it('round-trips exact text, unavailable metrics, zero and full numeric precision', async () => {
    const value = {
      ...entry(),
      commandLabel: '001,"line one"\r\nline two\rline three\n🙂',
      averageCpuPercent: 0,
      averageRssBytes: 1.0000000000000002,
      timeline: 'artifacts/run-1/timeline.ndjson',
      timedOut: false,
    };
    const csv = await encodeHistoryCatalog([value]);
    expect(await decodeHistoryCatalog(csv)).toEqual([value]);
    expect(csv.split('\n')).toHaveLength(3);
    expect(csv).toContain('1.0000000000000002');
  });

  it('writes an explicit header for an empty catalog', async () => {
    const csv = await encodeHistoryCatalog([]);
    expect(csv).toBe(`${HISTORY_COLUMNS.join(',')}\n`);
    expect(await decodeHistoryCatalog(csv)).toEqual([]);
  });

  it.each([
    ['duplicate headers', (csv: string) => csv.replace('schemaVersion,id,', 'id,id,')],
    ['unknown headers', (csv: string) => csv.replace('schemaVersion', 'version')],
    ['missing cells', (csv: string) => csv.replace(/,[^,\n]*\n$/, '\n')],
    ['extra cells', (csv: string) => csv.replace(/\n$/, ',extra\n')],
    ['noncanonical records', (csv: string) => csv.slice(0, -1)],
  ])('rejects %s', async (_name, corrupt) => {
    await expect(
      decodeHistoryCatalog(corrupt(await encodeHistoryCatalog([entry()]))),
    ).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });

  it('rejects duplicate identities before accepting or rewriting entries', async () => {
    const value = entry();
    await expect(encodeHistoryCatalog([value, value])).rejects.toThrow('must be unique');
    const csv = await encodeHistoryCatalog([value]);
    await expect(decodeHistoryCatalog(csv + csv.split('\n')[1] + '\n')).rejects.toThrow(
      'must be unique',
    );
  });

  it.each([
    ['schemaVersion', 2],
    ['id', '../escape'],
    ['artifact', '../result.json'],
    ['artifact', '/absolute.json'],
    ['timeline', 'artifacts//timeline.ndjson'],
    ['sha256', 'bad'],
    ['startedAt', '2026-02-30T00:00:00.000Z'],
    ['averageCpuPercent', Infinity],
    ['averageRssBytes', -1],
    ['cpuCoverageRatio', 1.1],
    ['rssCoverageRatio', -0.1],
    ['cpuQuality', 'guessed'],
    ['rssQuality', 'unknown'],
    ['samplesCollected', 6],
    ['samplesRetained', 1.5],
    ['kind', 'series'],
    ['backend', 'windows'],
    ['phase', 'invalid'],
    ['attempt', 1],
    ['exitCode', 256],
    ['signal', 'SIGTERM'],
    ['timedOut', true],
    ['observationReason', 'target-exited'],
    ['interrupted', 'false'],
  ])('rejects invalid %s values', (column, value) => {
    expect(() => validateHistoryEntry({ ...entry(), [column]: value })).toThrow();
  });

  it('rejects unknown fields and nonobjects', () => {
    expect(() => validateHistoryEntry({ ...entry(), extra: true })).toThrow('version-one fields');
    expect(() => validateHistoryEntry(null)).toThrow('must be an object');
  });

  it.each([
    ['durationMs', ''],
    ['durationMs', '01000'],
    ['averageCpuPercent', 'NaN'],
    ['interrupted', 'FALSE'],
    ['commandLabel', 'not-json'],
    ['commandLabel', ' "not-canonical"'],
    ['commandLabel', '42'],
  ])('rejects corrupted scalar encoding in %s', async (column, cell) => {
    const csv = await historyCsvTestModule.loadHistoryCsv();
    const rows = csv.parseCsv(await encodeHistoryCatalog([entry()])).map((row) => [...row]);
    rows[1]![HISTORY_COLUMNS.findIndex((known) => known === column)] = cell;
    await expect(decodeHistoryCatalog(csv.stringifyCsv(rows))).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });

  it('preserves explicit zero coverage and independently valid signal termination', async () => {
    const value = {
      ...entry(),
      exitCode: null,
      signal: 'SIGTERM',
      interrupted: true,
      timedOut: true,
      rssCoverageRatio: 0,
    };
    expect(await decodeHistoryCatalog(await encodeHistoryCatalog([value]))).toEqual([value]);
    expect(() => validateHistoryEntry({ ...value, signal: 'TERM' })).toThrow('signal name');
  });

  it('validates observation stops without accepting owned-command exit metadata', async () => {
    const value = {
      ...entry(),
      kind: 'observation' as const,
      exitCode: null,
      observationReason: 'target-exited' as const,
    };
    expect(await decodeHistoryCatalog(await encodeHistoryCatalog([value]))).toEqual([value]);
    expect(() => validateHistoryEntry({ ...value, exitCode: 0 })).toThrow('target termination');
    expect(() => validateHistoryEntry({ ...value, signal: 'SIGTERM' })).toThrow(
      'target termination',
    );
    expect(() => validateHistoryEntry({ ...value, timedOut: false })).toThrow('target termination');
    expect(() => validateHistoryEntry({ ...value, observationReason: null })).toThrow('required');
    expect(() => validateHistoryEntry({ ...value, observationReason: 'guessed' })).toThrow(
      'supported',
    );
    expect(() => validateHistoryEntry({ ...value, interrupted: true })).toThrow('stop reason');
  });

  it('rejects oversized entry lists before serialization and nontext input before parsing', async () => {
    await expect(
      encodeHistoryCatalog(Array.from({ length: MAX_HISTORY_ENTRIES + 1 }, entry)),
    ).rejects.toThrow('at most');
    await expect(decodeHistoryCatalog(null as unknown as string)).rejects.toThrow(
      'must be CSV text',
    );
  });
});

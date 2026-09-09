import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import type { HistoryEntry, HistoryQueryOptions } from '@model/history';
import { decodeHistoryCatalog, encodeHistoryCatalog } from '@services/history/codec';
import { projectHistoryEntry } from '@services/history/projection';
import { normalizeHistoryQueryOptions, queryHistoryEntries } from '@services/history/query';
import { exportHistoryCsv, renderHistoryEntries } from '@services/history/render';

jest.mock(
  '@services/history/csv',
  () => jest.requireActual('@fixtures/history-csv').historyCsvTestModule,
);

const entry = (id: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
  ...projectHistoryEntry(reportResult(), {
    id,
    artifact: `artifacts/${id}/result.json`,
    sha256: 'a'.repeat(64),
  }),
  ...overrides,
});

describe('history queries', () => {
  it('defaults to newest-first with stable ordering and 100-entry pagination', async () => {
    const entries = Array.from({ length: 102 }, (_, index) =>
      entry(`run-${index}`, {
        startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      }),
    );
    const selected = await queryHistoryEntries(entries);
    expect(selected).toHaveLength(100);
    expect(selected[0]?.id).toBe('run-101');
    expect(selected.at(-1)?.id).toBe('run-2');
    expect(entries[0]?.id).toBe('run-0');
  });

  it('applies exact filters and inclusive dates before pagination', async () => {
    const entries = [
      entry('other', { commandLabel: 'build extra' }),
      entry('older', { commandLabel: 'build', startedAt: '2025-12-31T00:00:00.000Z' }),
      entry('warmup', { commandLabel: 'build', seriesId: 'series-1', phase: 'warmup', attempt: 1 }),
      entry('measured-1', {
        commandLabel: 'build',
        seriesId: 'series-1',
        phase: 'measured',
        attempt: 1,
      }),
      entry('measured-2', {
        commandLabel: 'build',
        seriesId: 'series-1',
        phase: 'measured',
        attempt: 2,
      }),
    ];
    const selected = await queryHistoryEntries(entries, {
      label: 'build',
      kind: 'run',
      phase: 'measured',
      since: '2026-01-01',
      until: '2026-01-01T00:00:00Z',
      offset: 1,
      limit: 1,
    });
    expect(selected.map(({ id }) => id)).toEqual(['measured-2']);
  });

  it.each([true, false])('keeps unavailable values last when descending=%s', async (descending) => {
    const entries = [
      entry('missing', { averageCpuPercent: null }),
      entry('zero', { averageCpuPercent: 0 }),
      entry('high', { averageCpuPercent: 200.5 }),
    ];
    expect(
      (await queryHistoryEntries(entries, { sortBy: 'averageCpuPercent', descending })).map(
        ({ id }) => id,
      ),
    ).toEqual(descending ? ['high', 'zero', 'missing'] : ['zero', 'high', 'missing']);
    expect(await queryHistoryEntries(entries, { limit: 0 })).toEqual([]);
  });

  it.each([
    { since: 'yesterday' },
    { since: '2026-02-30' },
    { since: '2026-01-01T01:00:00' },
    { since: '2026-01-02', until: '2026-01-01' },
    { limit: -1 },
    { limit: 100_001 },
    { offset: 1.5 },
    { sortBy: 'commandLabel' },
    { descending: 'false' },
    { label: 42 },
    { phase: 'all' },
    { kind: 'series' },
  ])('rejects invalid query %j before loading CSV', (options) => {
    expect(() => normalizeHistoryQueryOptions(options as HistoryQueryOptions)).toThrow();
  });

  it('accepts explicit timezone filters and compares instants', async () => {
    expect(
      await queryHistoryEntries([entry('run-1')], { since: '2026-01-01T01:00:00+01:00' }),
    ).toHaveLength(1);
    expect(normalizeHistoryQueryOptions()).toEqual({
      sortBy: 'startedAt',
      descending: true,
      limit: 100,
      offset: 0,
    });
    expect(() => normalizeHistoryQueryOptions(null as unknown as HistoryQueryOptions)).toThrow(
      'object',
    );
  });
});

describe('history presentation', () => {
  it('uses lossless catalog cells for explicit export projections', async () => {
    const entries = [
      entry('run-1', { commandLabel: '001, "quote"\r\nline\r', averageCpuPercent: 0 }),
    ];
    const csv = await exportHistoryCsv(entries);
    expect(csv).toBe(await encodeHistoryCatalog(entries));
    expect(await decodeHistoryCatalog(csv)).toEqual(entries);
    expect(await exportHistoryCsv(entries, ['id', 'averageCpuPercent', 'averageRssBytes'])).toBe(
      'id,averageCpuPercent,averageRssBytes\n"""run-1""",0,\n',
    );
  });

  it.each([{ columns: [] }, { columns: ['id', 'id'] }, { columns: ['secret'] }])(
    'rejects invalid export columns %j',
    async ({ columns }) => {
      await expect(exportHistoryCsv([], columns)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_ARGUMENT,
      });
    },
  );

  it('renders missing metrics, dropped samples and terminal-safe text', () => {
    const rendered = renderHistoryEntries([
      entry('run-1', {
        commandLabel: '\u001b[31mred\nlabel',
        averageCpuPercent: null,
        maxObservedRssBytes: null,
      }),
    ]);
    expect(rendered).toContain('redlabel');
    expect(rendered).not.toContain('\u001b');
    expect(rendered).toContain('CPU unavailable');
    expect(rendered).toContain('max RSS unavailable');
    expect(rendered).toContain('samples 5/5 retained; 0 dropped');
    expect(renderHistoryEntries([])).toBe('No saved history entries.\n');
  });

  it.each(['kind', 'cpuQuality', 'rssQuality', 'samplesCollected', 'phase', 'attempt'])(
    'rejects forged %s values before emitting terminal controls',
    (column) => {
      const forged = { ...entry('run-1'), [column]: '\u001b[31mforged' };
      expect(() => renderHistoryEntries([forged as HistoryEntry])).toThrow();
    },
  );

  it('distinguishes signal, timeout and observation outcomes in series history', () => {
    const rendered = renderHistoryEntries([
      entry('signal', {
        exitCode: null,
        signal: 'SIGTERM',
        seriesId: 'series-1',
        phase: 'measured',
        attempt: 1,
      }),
      entry('timeout', { timedOut: true, interrupted: true }),
      entry('observation', {
        kind: 'observation',
        exitCode: null,
        observationReason: 'target-exited',
      }),
    ]);
    expect(rendered).toContain('SIGTERM');
    expect(rendered).toContain('timed out');
    expect(rendered).toContain('target-exited');
    expect(rendered).toContain('series-1 measured 1');
  });
});

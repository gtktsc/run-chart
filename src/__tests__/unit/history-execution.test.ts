import { executeHistory } from '@cli/history';
import { writeText } from '@cli/output';
import { executeCompare, executeShow } from '@cli/saved';
import { reportResult } from '@fixtures/report-result';
import { projectHistoryEntry } from '@services/history/projection';
import { exportHistoryCsv } from '@services/history/render';
import {
  importHistoryArtifact,
  listHistory,
  rebuildHistory,
  resolveHistoryArtifact,
} from '@services/history/store';

jest.mock('@services/history/store', () => ({
  importHistoryArtifact: jest.fn(),
  listHistory: jest.fn(),
  rebuildHistory: jest.fn(),
  resolveHistoryArtifact: jest.fn(),
}));
jest.mock('@services/history/render', () => ({
  ...jest.requireActual('@services/history/render'),
  exportHistoryCsv: jest.fn(async () => 'id,durationMs\n'),
}));
jest.mock('@cli/output', () => ({ writeText: jest.fn() }));
jest.mock('@cli/saved', () => ({ executeCompare: jest.fn(), executeShow: jest.fn() }));

const entry = () =>
  projectHistoryEntry(reportResult(), {
    id: 'a'.repeat(64),
    artifact: `artifacts/${'a'.repeat(64)}/result.json`,
    sha256: 'b'.repeat(64),
  });

describe('history CLI execution', () => {
  beforeEach(() => jest.resetAllMocks());

  it('prints filtered records as JSON on stdout', async () => {
    jest.mocked(listHistory).mockResolvedValue([entry()]);
    expect(
      await executeHistory({
        mode: 'history',
        action: 'list',
        directory: 'history',
        format: 'json',
        query: { label: 'example build', limit: 1 },
      }),
    ).toBe(0);
    expect(listHistory).toHaveBeenCalledWith('history', { label: 'example build', limit: 1 });
    expect(writeText).toHaveBeenCalledWith(
      process.stdout,
      `${JSON.stringify([entry()], null, 2)}\n`,
    );
  });

  it('passes CSV projection to the library-backed exporter', async () => {
    jest.mocked(listHistory).mockResolvedValue([entry()]);
    jest.mocked(exportHistoryCsv).mockResolvedValue('id,durationMs\n');
    expect(
      await executeHistory({
        mode: 'history',
        action: 'list',
        directory: 'history',
        format: 'csv',
        query: {},
        columns: ['id', 'durationMs'],
      }),
    ).toBe(0);
    expect(exportHistoryCsv).toHaveBeenCalledWith([entry()], ['id', 'durationMs']);
    expect(writeText).toHaveBeenCalledWith(process.stdout, 'id,durationMs\n');
  });

  it('imports and rebuilds only the explicit history directory', async () => {
    jest.mocked(importHistoryArtifact).mockResolvedValue([entry()]);
    jest.mocked(rebuildHistory).mockResolvedValue([entry()]);
    expect(
      await executeHistory({
        mode: 'history',
        action: 'import',
        directory: 'history',
        file: 'saved.json',
      }),
    ).toBe(0);
    expect(importHistoryArtifact).toHaveBeenCalledWith('history', 'saved.json');
    expect(await executeHistory({ mode: 'history', action: 'rebuild', directory: 'history' })).toBe(
      0,
    );
    expect(rebuildHistory).toHaveBeenCalledWith('history');
  });

  it('resolves recorded timelines before calling the existing saved-file renderer', async () => {
    jest.mocked(resolveHistoryArtifact).mockResolvedValue('history/full.ndjson');
    expect(
      await executeHistory({
        mode: 'history',
        action: 'show',
        directory: 'history',
        id: 'capture',
        timeline: true,
        format: 'csv',
        reportOptions: {},
        noColor: false,
      }),
    ).toBe(0);
    expect(resolveHistoryArtifact).toHaveBeenCalledWith('history', 'capture', { timeline: true });
    expect(executeShow).toHaveBeenCalledWith({
      mode: 'show',
      file: 'history/full.ndjson',
      format: 'csv',
      reportOptions: {},
      noColor: false,
    });
  });

  it('uses validated archived artifacts and preserves comparison check statuses', async () => {
    jest
      .mocked(resolveHistoryArtifact)
      .mockResolvedValueOnce('history/a.json')
      .mockResolvedValueOnce('history/b.json');
    jest.mocked(executeCompare).mockResolvedValue(4);
    expect(
      await executeHistory({
        mode: 'history',
        action: 'compare',
        directory: 'history',
        baselineId: 'a',
        candidateId: 'b',
        format: 'json',
        comparisonOptions: { check: true, thresholds: { durationMs: { absolute: 1 } } },
      }),
    ).toBe(4);
    expect(executeCompare).toHaveBeenCalledWith({
      mode: 'compare',
      baseline: 'history/a.json',
      candidate: 'history/b.json',
      format: 'json',
      comparisonOptions: { check: true, thresholds: { durationMs: { absolute: 1 } } },
    });
  });

  it('does not render anything when history resolution fails', async () => {
    const failure = new Error('Unknown history ID');
    jest.mocked(resolveHistoryArtifact).mockRejectedValue(failure);
    await expect(
      executeHistory({
        mode: 'history',
        action: 'show',
        directory: 'history',
        id: 'missing',
        timeline: false,
        format: 'text',
        reportOptions: {},
        noColor: false,
      }),
    ).rejects.toBe(failure);
    expect(executeShow).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
});

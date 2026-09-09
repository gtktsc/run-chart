import { helpText } from '@cli/help';
import { parseCli } from '@cli/parse';

const historyDir = ['--history-dir', 'saved history'];

describe('history CLI arguments', () => {
  it('requires an explicit history directory and keeps import paths literal', () => {
    expect(parseCli(['history', 'import', 'a b.json', ...historyDir])).toEqual({
      mode: 'history',
      action: 'import',
      directory: 'saved history',
      file: 'a b.json',
    });
    expect(parseCli(['history', 'rebuild', ...historyDir])).toEqual({
      mode: 'history',
      action: 'rebuild',
      directory: 'saved history',
    });
  });

  it('parses explicit query, ordering, paging, and CSV projection options', () => {
    expect(
      parseCli([
        'history',
        'list',
        ...historyDir,
        '--label',
        'build',
        '--kind',
        'run',
        '--since',
        '2026-01-01T00:00:00.000Z',
        '--until',
        '2026-09-09T00:00:00.000Z',
        '--phase',
        'measured',
        '--sort',
        'durationMs',
        '--ascending',
        '--limit',
        '20',
        '--offset',
        '2',
        '--format',
        'csv',
        '--columns',
        'id,durationMs',
      ]),
    ).toMatchObject({
      mode: 'history',
      action: 'list',
      directory: 'saved history',
      format: 'csv',
      columns: ['id', 'durationMs'],
      query: {
        label: 'build',
        kind: 'run',
        since: '2026-01-01T00:00:00.000Z',
        until: '2026-09-09T00:00:00.000Z',
        phase: 'measured',
        sortBy: 'durationMs',
        descending: false,
        limit: 20,
        offset: 2,
      },
    });
  });

  it('reuses saved-show presentation and comparison threshold validation', () => {
    expect(
      parseCli(['history', 'show', 'capture-id', ...historyDir, '--summary', '--timeline']),
    ).toMatchObject({
      mode: 'history',
      action: 'show',
      id: 'capture-id',
      timeline: true,
      format: 'text',
      reportOptions: { summary: true },
    });
    expect(
      parseCli([
        'history',
        'compare',
        'first',
        'second',
        ...historyDir,
        '--check',
        '--max-duration-increase-ms',
        '5',
        '--format',
        'json',
      ]),
    ).toMatchObject({
      mode: 'history',
      action: 'compare',
      baselineId: 'first',
      candidateId: 'second',
      format: 'json',
      comparisonOptions: { check: true, thresholds: { durationMs: { absolute: 5 } } },
    });
  });

  it.each([
    ['history'],
    ['history', 'list'],
    ['history', 'delete', ...historyDir],
    ['history', 'list', '--history-dir', ''],
    ['history', 'list', '--history-dir', 'x\0y'],
    ['history', 'list', ...historyDir, 'unexpected'],
    ['history', 'import', ...historyDir],
    ['history', 'show', 'a', 'b', ...historyDir],
    ['history', 'compare', 'a', ...historyDir],
    ['history', 'list', ...historyDir, '--', 'node'],
    ['history', 'list', ...historyDir, '--kind', 'series'],
    ['history', 'list', ...historyDir, '--unknown'],
    ['history', 'list', ...historyDir, '--format', 'markdown'],
    ['history', 'list', ...historyDir, '--format', 'csv', '--columns', ''],
    ['history', 'import', '', ...historyDir],
    ['history', 'show', 'a\0b', ...historyDir],
    ['history', 'show', 'a', ...historyDir, '--width', '19'],
    ['history', 'show', 'a', ...historyDir, '--width', 'wide'],
    ['history', 'list', ...historyDir, '--phase', 'other'],
    ['history', 'list', ...historyDir, '--sort', 'wrong'],
    ['history', 'list', ...historyDir, '--limit', '-1'],
    ['history', 'list', ...historyDir, '--offset', '1.2'],
    ['history', 'list', ...historyDir, '--since', 'not-date'],
    [
      'history',
      'list',
      ...historyDir,
      '--since',
      '2026-02-01T00:00:00.000Z',
      '--until',
      '2026-01-01T00:00:00.000Z',
    ],
    ['history', 'list', ...historyDir, '--columns', 'id'],
    ['history', 'list', ...historyDir, '--format', 'csv', '--columns', 'id,id'],
    ['history', 'list', ...historyDir, '--format', 'csv', '--columns', 'missing'],
    ['history', 'list', ...historyDir, '--format', 'json', '--format', 'text'],
    ['history', 'show', 'a', ...historyDir, '--format', 'csv', '--summary'],
    ['history', 'show', 'a', ...historyDir, '--summary', '--compact'],
    ['history', 'compare', 'a', 'b', ...historyDir, '--check'],
    ['history', 'rebuild', ...historyDir, '--format', 'json'],
  ])('rejects invalid history arguments %j', (...args) => {
    expect(() => parseCli(args)).toThrow(
      expect.objectContaining({ code: 'ERR_RUN_CHART_INVALID_ARGUMENT' }),
    );
  });

  it('accepts opt-in history for each capture command without changing literal child argv', () => {
    expect(parseCli(['run', ...historyDir, '--', 'node', '--history-dir', 'child'])).toMatchObject({
      mode: 'run',
      historyDir: 'saved history',
      command: { program: 'node', args: ['--history-dir', 'child'] },
    });
    expect(parseCli(['attach', '--pid', '123', '--duration', '100', ...historyDir])).toMatchObject({
      mode: 'attach',
      historyDir: 'saved history',
    });
    expect(
      parseCli(['repeat', '--runs', '1', '--output-dir', 'runs', ...historyDir, '--', 'node']),
    ).toMatchObject({ mode: 'repeat', historyDir: 'saved history' });
  });

  it('shares query defaults and zero-limit semantics with the public API', () => {
    expect(parseCli(['history', 'list', ...historyDir])).toMatchObject({
      mode: 'history',
      action: 'list',
      format: 'text',
      query: { sortBy: 'startedAt', descending: true, limit: 100, offset: 0 },
    });
    expect(parseCli(['history', 'list', ...historyDir, '--limit', '0'])).toMatchObject({
      query: { limit: 0 },
    });
    expect(parseCli(['history', 'show', 'capture', ...historyDir, '--width', '60'])).toMatchObject({
      reportOptions: { width: 60 },
    });
  });

  it.each([
    ['run', '--history-dir', '', '--', 'node'],
    ['attach', '--pid', '1', '--duration', '100', '--history-dir', 'a\0b'],
    ['repeat', '--runs', '1', '--output-dir', 'new', '--history-dir', '', '--', 'node'],
  ])('rejects invalid capture store paths %j', (...args) => {
    expect(() => parseCli(args)).toThrow(
      expect.objectContaining({ code: 'ERR_RUN_CHART_INVALID_ARGUMENT' }),
    );
  });

  it('shows history help without requiring a store', () => {
    expect(parseCli(['history', '--help'])).toEqual({ mode: 'help', command: 'history' });
    expect(parseCli(['history', 'show', '--help'])).toEqual({ mode: 'help', command: 'history' });
    expect(parseCli(['history', '-h'])).toEqual({ mode: 'help', command: 'history' });
    expect(parseCli(['history', '--version'])).toEqual({ mode: 'version' });
    expect(parseCli(['history', '-V'])).toEqual({ mode: 'version' });
    expect(parseCli(['history', 'list', '--version'])).toEqual({ mode: 'version' });
    expect(helpText()).toContain('history');
    expect(helpText('run')).toContain('--history-dir');
    expect(helpText('history')).toContain('rebuild');
  });
});

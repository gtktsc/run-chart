import { helpText } from '@cli/help';
import { parseCli } from '@cli/parse';

describe('explicit repeat CLI', () => {
  it('requires explicit repetitions and preserves literal workload arguments', () => {
    expect(
      parseCli([
        'repeat',
        '--runs',
        '3',
        '--warmup',
        '1',
        '--output-dir',
        'a b',
        '--interval',
        '100',
        '--timeout',
        '500',
        '--cwd',
        'work',
        '--live',
        '--summary',
        '--',
        'show',
        '--help',
        '--',
      ]),
    ).toMatchObject({
      mode: 'repeat',
      command: { program: 'show', args: ['--help', '--'], cwd: 'work' },
      repeatOptions: {
        runs: 3,
        warmup: 1,
        outputDir: 'a b',
        runOptions: { intervalMs: 100, timeoutMs: 500 },
      },
      live: true,
      reportOptions: { summary: true },
    });
    expect(parseCli(['repeat', '--runs', '1', '--output-dir', 'new', '--', 'node'])).toMatchObject({
      repeatOptions: { warmup: 0 },
    });
    expect(parseCli(['--', 'repeat'])).toMatchObject({
      mode: 'run',
      command: { program: 'repeat' },
    });
  });

  it.each([
    ['repeat', '--output-dir', 'new', '--', 'node'],
    ['repeat', '--runs', '1', '--', 'node'],
    ['repeat', '--runs', '0', '--output-dir', 'new', '--', 'node'],
    ['repeat', '--runs', '1001', '--output-dir', 'new', '--', 'node'],
    ['repeat', '--runs', '1', '--warmup', '1001', '--output-dir', 'new', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', '', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', 'a\0b', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', 'new'],
    ['repeat', '--runs', '1', '--output-dir', 'new', '--output', 'other', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', 'new', '--timeline', 'other', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', 'new', '--child-stdout', 'other', '--', 'node'],
    ['repeat', '--runs', '1', '--output-dir', 'new', '--summary', '--compact', '--', 'node'],
  ])('rejects invalid or unsupported repeat options %j', (...args) => {
    expect(() => parseCli(args)).toThrow(
      expect.objectContaining({ code: 'ERR_RUN_CHART_INVALID_ARGUMENT' }),
    );
  });

  it('documents every new command and its behavior', () => {
    expect(parseCli(['repeat', '--help'])).toEqual({ mode: 'help', command: 'repeat' });
    expect(helpText()).toContain('repeat');
    expect(helpText('run')).toContain('--child-stdout');
    expect(helpText('run')).toContain('--timeline');
    expect(helpText('compare')).toContain('--max-rss-increase-percent');
    expect(helpText('compare')).toContain('4');
    expect(helpText('show')).toContain('timeline');
    expect(helpText('attach')).toContain('--duration');
  });
});

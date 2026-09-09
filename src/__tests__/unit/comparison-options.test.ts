import { parseArgs } from 'node:util';

import { comparisonCliOptions, parseComparisonOptions } from '@cli/comparison-options';

const parse = (args: string[]) =>
  parseComparisonOptions(
    parseArgs({ args, options: comparisonCliOptions }).values as Record<
      string,
      string | boolean | undefined
    >,
  );

describe('comparison CLI options', () => {
  it('keeps checking disabled by default and parses all explicit metric budgets', () => {
    expect(parse([])).toEqual({ format: 'text', comparisonOptions: {} });
    expect(
      parse([
        '--format',
        'json',
        '--check',
        '--max-duration-increase-ms',
        '0.5',
        '--max-duration-increase-percent',
        '5',
        '--max-cpu-increase-ms',
        '10',
        '--max-cpu-increase-percent',
        '1',
        '--max-rss-increase-bytes',
        '1024',
        '--max-rss-increase-percent',
        '2',
        '--min-coverage',
        '0.95',
      ]),
    ).toEqual({
      format: 'json',
      comparisonOptions: {
        check: true,
        minCoverage: 0.95,
        thresholds: {
          durationMs: { absolute: 0.5, percent: 5 },
          observedCpuMs: { absolute: 10, percent: 1 },
          maxObservedRssBytes: { absolute: 1024, percent: 2 },
        },
      },
    });
    expect(parse(['--format', 'markdown']).format).toBe('markdown');
  });

  it.each([
    ['--check'],
    ['--max-duration-increase-ms', '1'],
    ['--min-coverage', '0.5'],
    ['--format', 'yaml'],
    ['--check', '--max-duration-increase-ms', 'NaN'],
    ['--check', '--max-duration-increase-ms', '1e3'],
    ['--check', '--max-rss-increase-bytes', '1.5'],
    ['--check', '--max-duration-increase-ms', '0', '--min-coverage', '1.1'],
  ])('rejects invalid or ineffective options %j', (...args) => {
    expect(() => parse(args)).toThrow();
  });
});

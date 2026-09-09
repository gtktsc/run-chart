import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { reportResult } from '@fixtures/report-result';

import { runCli } from './helpers';

const truncatedResult = (): RunResult => {
  const original = reportResult();
  return {
    ...original,
    samples: original.samples.slice(-2),
    measurement: { ...original.measurement, maxSamples: 2 },
    // Earlier low-CPU intervals can lower the whole-run average below the retained 80%.
    summary: { ...original.summary, averageCpuPercent: 60 },
    history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
  };
};

const contradictions = [
  {
    name: 'CPU integral below retained observations',
    path: 'summary.averageCpuPercent',
    durationMs: 1000,
    summary: { averageCpuPercent: 0 },
  },
  {
    name: 'CPU integral above the possible evicted contribution',
    path: 'summary.averageCpuPercent',
    durationMs: 1000,
    summary: { averageCpuPercent: 200 },
  },
  {
    name: 'CPU coverage extending past the final observation',
    path: 'summary.cpuCoveredMs',
    durationMs: 2000,
    summary: { cpuCoveredMs: 1500, cpuCoverageRatio: 0.75 },
  },
];

const consumers = ['text', 'json', 'csv', 'baseline', 'candidate'] as const;

describe('compiled saved-result validation', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-json-validation-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(
    contradictions.flatMap((contradiction) =>
      consumers.map((consumer) => ({ ...contradiction, consumer })),
    ),
  )('rejects $name in $consumer before emitting output', async (testCase) => {
    const original = truncatedResult();
    const invalid = join(directory, 'invalid.json');
    const valid = join(directory, 'valid.json');
    await writeFile(
      invalid,
      JSON.stringify({
        ...original,
        durationMs: testCase.durationMs,
        summary: { ...original.summary, ...testCase.summary },
      }),
    );
    await writeFile(valid, JSON.stringify(original));
    const args =
      testCase.consumer === 'baseline'
        ? ['compare', invalid, valid]
        : testCase.consumer === 'candidate'
          ? ['compare', valid, invalid]
          : ['show', invalid, '--format', testCase.consumer];

    const result = await runCli(args);

    expect(result.code).toBe(1);
    expect(result.signal).toBeNull();
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`run-chart: ${ERROR_CODES.INVALID_RESULT}: ${testCase.path} `);
    expect(result.stderr.trimEnd().split('\n')).toHaveLength(1);
    expect(result.stderr).not.toContain('earlier samples were dropped');
  });

  it.each(
    [false, true].flatMap((truncated) =>
      (['text', 'json', 'csv'] as const).map((format) => ({ truncated, format })),
    ),
  )(
    'accepts old schema additions omitted, truncated=$truncated, format=$format',
    async (testCase) => {
      const saved = testCase.truncated ? truncatedResult() : reportResult();
      const file = join(directory, 'saved.json');
      await writeFile(file, JSON.stringify(saved));

      const result = await runCli(['show', file, '--format', testCase.format]);

      expect(result.code).toBe(0);
      expect(result.signal).toBeNull();
      if (testCase.format === 'json') expect(JSON.parse(result.stdout)).toEqual(saved);
      else if (testCase.format === 'csv') {
        expect(result.stdout).toMatch(/^elapsed_ms,interval_ms,/);
        expect(result.stdout.trimEnd().split('\n')).toHaveLength(saved.samples.length + 1);
      } else expect(result.stdout).toContain('RSS');
      expect(result.stderr).toBe(
        testCase.format === 'csv' && testCase.truncated
          ? 'run-chart: CSV contains retained samples only; 3 earlier samples were dropped.\n'
          : '',
      );
    },
  );

  it('compares a valid truncated run whose whole-run CPU average is below its retained average', async () => {
    const saved = truncatedResult();
    const file = join(directory, 'saved.json');
    await writeFile(file, JSON.stringify(saved));

    const result = await runCli(['compare', file, file]);

    expect(result.code).toBe(0);
    expect(result.signal).toBeNull();
    expect(result.stdout).toContain('Baseline');
    expect(result.stdout).toMatch(/Average CPU \(%\)\s+60\.0\s+60\.0\s+0\.0\s+0\.0%/);
    expect(result.stderr).toBe('');
  });
});

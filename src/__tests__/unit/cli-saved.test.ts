import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { writeText } from '@cli/output';
import { executeCompare, executeShow } from '@cli/saved';
import type { ParsedCli } from '@cli/types';
import { reportResult } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';
import { createHistory } from '@services/sampling/history';
import { serializeObservationResult } from '@services/serialization/observation';
import { serializeResult } from '@services/serialization/serialize';
import { repeatCommandWithDependencies } from '@services/series/run';
import { prepareTimeline } from '@services/timeline/write';

jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeText: jest.fn(),
}));

const retainedResult = (): RunResult => {
  const result = reportResult();
  const history = createHistory(2);
  for (const sample of result.samples) history.add(sample);
  const collected = history.finish(result.durationMs);
  return {
    ...result,
    samples: collected.samples,
    summary: collected.summary,
    history: collected.history,
    measurement: {
      ...result.measurement,
      maxSamples: 2,
      cpuQuality: collected.cpuQuality,
      rssQuality: collected.rssQuality,
    },
  };
};
const observedResult = (result: RunResult): ObservationResult => {
  const { termination: _termination, ...measurement } = result;
  return {
    ...measurement,
    kind: 'observation',
    target: { pid: 42, processId: 'a'.repeat(64) },
    observation: { reason: 'duration-elapsed', requestedDurationMs: 1000 },
  };
};
const outputText = (stream: NodeJS.WritableStream): string =>
  jest
    .mocked(writeText)
    .mock.calls.filter(([destination]) => destination === stream)
    .map(([, text]) => text)
    .join('');

describe('saved CLI reports and comparisons', () => {
  let directory: string;
  const show = (
    file: string,
    format: 'json' | 'text' | 'csv',
  ): Extract<ParsedCli, { mode: 'show' }> => ({
    mode: 'show',
    file,
    format,
    reportOptions: { summary: true },
    noColor: true,
  });
  const saveTimeline = async (result: RunResult): Promise<string> => {
    const file = join(directory, 'timeline.ndjson');
    const writer = await prepareTimeline(file);
    for (const [index, sample] of reportResult().samples.entries()) writer.add(sample, index + 1);
    await writer.finish(result);
    return file;
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    directory = await mkdtemp(join(tmpdir(), 'run-chart-cli-saved-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(['json', 'text', 'csv'] as const)('exports saved runs as %s', async (format) => {
    const file = join(directory, 'run.json');
    await writeFile(file, serializeResult(reportResult()));
    await executeShow(show(file, format));
    if (format === 'json') expect(JSON.parse(outputText(process.stdout))).toEqual(reportResult());
    else if (format === 'csv') {
      expect(outputText(process.stdout)).toContain('elapsed_ms,interval_ms');
      expect(outputText(process.stdout).trim().split('\n')).toHaveLength(6);
    } else expect(outputText(process.stdout)).toContain('example build');
    expect(outputText(process.stderr)).toBe('');
  });

  it.each(['json', 'text', 'csv'] as const)(
    'exports observations as %s without inventing termination',
    async (format) => {
      const file = join(directory, 'observation.json');
      const result = observedResult(reportResult());
      await writeFile(file, serializeObservationResult(result));
      await executeShow(show(file, format));
      if (format === 'json') {
        expect(JSON.parse(outputText(process.stdout))).toEqual(result);
        expect(JSON.parse(outputText(process.stdout))).not.toHaveProperty('termination');
      } else if (format === 'text') {
        expect(outputText(process.stdout)).toContain('duration-elapsed');
        expect(outputText(process.stdout)).not.toContain('exit 0');
      } else expect(outputText(process.stdout).trim().split('\n')).toHaveLength(6);
    },
  );

  it.each(['run', 'observation'] as const)(
    'warns before exporting retained %s samples to CSV',
    async (kind) => {
      const file = join(directory, 'retained.json');
      const result = retainedResult();
      await writeFile(
        file,
        kind === 'run'
          ? serializeResult(result)
          : serializeObservationResult(observedResult(result)),
      );
      await executeShow(show(file, 'csv'));
      expect(outputText(process.stdout).trim().split('\n')).toHaveLength(3);
      expect(outputText(process.stderr)).toBe(
        'run-chart: CSV contains retained samples only; 3 earlier samples were dropped.\n',
      );
      expect(jest.mocked(writeText).mock.calls[0]![0]).toBe(process.stderr);
    },
  );

  it.each(['json', 'text'] as const)('exports series manifests as %s', async (format) => {
    const outputDir = join(directory, 'series');
    const { result } = await repeatCommandWithDependencies(
      { program: 'example', args: [] },
      { runs: 1, outputDir },
      { run: async () => reportResult() },
    );
    await executeShow(show(join(outputDir, 'series.json'), format));
    if (format === 'json') expect(JSON.parse(outputText(process.stdout))).toEqual(result);
    else expect(outputText(process.stdout)).toContain('1 measured / 1 requested');
    expect(outputText(process.stderr)).toBe('');
  });

  it('rejects series CSV and comparison inputs before emitting output', async () => {
    const outputDir = join(directory, 'series');
    await repeatCommandWithDependencies(
      { program: 'example', args: [] },
      { runs: 1, outputDir },
      { run: async () => reportResult() },
    );
    const file = join(outputDir, 'series.json');
    await expect(executeShow(show(file, 'csv'))).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
      message: expect.stringContaining('no samples'),
    });
    await expect(
      executeCompare({ mode: 'compare', baseline: file, candidate: file }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
      message: expect.stringContaining('individual run-0001.json'),
    });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('exports every timeline sample to CSV even when final result retains only two', async () => {
    const file = await saveTimeline(retainedResult());
    await executeShow(show(file, 'csv'));
    expect(outputText(process.stdout).trim().split('\n')).toHaveLength(6);
    expect(outputText(process.stderr)).toBe('');
  });

  it('renders a timeline report from complete history', async () => {
    const file = await saveTimeline(retainedResult());
    await executeShow({ ...show(file, 'text'), reportOptions: {} });
    expect(outputText(process.stdout)).toContain('example build');
    expect(outputText(process.stdout)).toContain('Timeline: 5 samples; entire observation window');
    expect(outputText(process.stderr)).toBe('');
  });

  it.each([false, true])(
    'exports timeline JSON with retention warning only when needed (dropped=%s)',
    async (dropped) => {
      const result = dropped ? retainedResult() : reportResult();
      const file = await saveTimeline(result);
      await executeShow(show(file, 'json'));
      expect(JSON.parse(outputText(process.stdout))).toEqual(result);
      expect(outputText(process.stderr)).toBe(
        dropped
          ? 'run-chart: JSON contains the final retained samples; export timeline CSV for all observations.\n'
          : '',
      );
    },
  );

  it.each([false, true])(
    'validates JSON and timeline comparison inputs and returns check status (timeline=%s)',
    async (timeline) => {
      const baseline = join(directory, 'baseline.json');
      await writeFile(baseline, serializeResult(reportResult()));
      const candidate = timeline ? await saveTimeline(reportResult()) : baseline;
      expect(
        await executeCompare({
          mode: 'compare',
          baseline,
          candidate,
          format: 'json',
          comparisonOptions: { check: true, thresholds: { observedCpuMs: { absolute: 0 } } },
        }),
      ).toBe(4);
      expect(JSON.parse(outputText(process.stdout))).toMatchObject({
        kind: 'comparison',
        check: { status: 'inconclusive', exitCode: 4 },
      });
      expect(outputText(process.stderr)).toBe('');
    },
  );

  it.each([
    ['{malformed', ERROR_CODES.INVALID_RESULT],
    ['null', ERROR_CODES.INVALID_RESULT],
    ['{"schemaVersion":2}', ERROR_CODES.SCHEMA_VERSION],
  ])('rejects malformed saved artifacts before output: %s', async (json, code) => {
    const file = join(directory, 'invalid.json');
    await writeFile(file, json);
    await expect(executeShow(show(file, 'json'))).rejects.toMatchObject({ code });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('does not emit a partial comparison if candidate validation fails', async () => {
    const baseline = join(directory, 'baseline.json');
    const candidate = join(directory, 'candidate.json');
    await writeFile(baseline, serializeResult(reportResult()));
    await writeFile(candidate, '{');
    await expect(executeCompare({ mode: 'compare', baseline, candidate })).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(writeText).not.toHaveBeenCalled();
  });
});

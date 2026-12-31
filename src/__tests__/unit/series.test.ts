import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { RunChartError } from '@services/errors';
import { parseResult } from '@services/serialization/parse';
import { renderSeries } from '@services/series/render';
import { repeatCommandWithDependencies } from '@services/series/run';
import { parseSeries, serializeSeries } from '@services/series/serialize';

describe('explicit repeated runs', () => {
  let directory: string;
  let outputDir: string;
  const command = { program: 'example', args: ['private argument'] };
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-series-'));
    outputDir = join(directory, 'results');
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('runs sequentially and saves independent private runs plus a compact manifest', async () => {
    const phases: string[] = [];
    let active = false;
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, warmup: 1, outputDir },
      {
        run: async (_command, _options, phase, index) => {
          expect(active).toBe(false);
          active = true;
          phases.push(`${phase}:${index}`);
          await Promise.resolve();
          active = false;
          return reportResult();
        },
      },
    );
    expect(phases).toEqual(['warmup:1', 'measured:1', 'measured:2', 'measured:3']);
    expect(outcome).toMatchObject({
      cliExitCode: 0,
      manifestSaved: true,
      result: {
        completion: { reason: 'completed', exitCode: 0 },
        statistics: {
          durationMs: { count: 3, excluded: 0, median: 1000 },
          observedCpuMs: { count: 0, excluded: 3 },
        },
      },
    });
    expect((await stat(outputDir)).mode & 0o777).toBe(0o700);
    expect(await readdir(outputDir)).toEqual([
      'run-0001.json',
      'run-0002.json',
      'run-0003.json',
      'series.json',
      'warmup-0001.json',
    ]);
    const manifest = await readFile(join(outputDir, 'series.json'), 'utf8');
    expect(manifest).not.toContain('private argument');
    expect(manifest).not.toContain('"samples"');
    expect(parseSeries(manifest)).toEqual(outcome.result);
    expect((await stat(join(outputDir, 'series.json'))).mode & 0o777).toBe(0o600);
    expect(parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).durationMs).toBe(
      1000,
    );
    expect(renderSeries(outcome.result)).toContain('3 measured / 3 requested');
  });

  it('stops on the first failing measured run and preserves child status', async () => {
    let calls = 0;
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, outputDir },
      {
        run: async () => {
          const result = reportResult();
          return {
            ...result,
            termination: { ...result.termination, exitCode: ++calls === 2 ? 7 : 0 },
          };
        },
      },
    );
    expect(calls).toBe(2);
    expect(outcome).toMatchObject({
      cliExitCode: 7,
      result: {
        completion: { reason: 'run-failed', exitCode: 7 },
        statistics: { durationMs: { count: 1, excluded: 1 } },
      },
    });
    expect(
      parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8')).attempts,
    ).toHaveLength(2);
  });

  it('does not ignore a warmup failure or start measured runs afterward', async () => {
    const run = jest.fn(async () => ({
      ...reportResult(),
      termination: { ...reportResult().termination, exitCode: 5 },
    }));
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, warmup: 2, outputDir },
      { run },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome.cliExitCode).toBe(5);
    expect(outcome.result.statistics.durationMs).toMatchObject({
      count: 0,
      excluded: 0,
      median: null,
    });
  });

  it('stops between attempts on cancellation and records graceful partial completion', async () => {
    const controller = new AbortController();
    const run = jest.fn(async () => {
      controller.abort('SIGINT');
      return reportResult();
    });
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, outputDir, runOptions: { signal: controller.signal } },
      { run },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 130,
      result: { completion: { reason: 'interrupted', exitCode: 130 } },
    });
    expect(
      parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8')).attempts,
    ).toHaveLength(1);
  });

  it('uses timeout status 124 without continuing the series', async () => {
    const result = reportResult();
    const run = jest.fn(async () => ({
      ...result,
      termination: {
        ...result.termination,
        interrupted: true,
        timedOut: true,
        requestedSignal: 'SIGTERM' as const,
      },
    }));
    const outcome = await repeatCommandWithDependencies(command, { runs: 3, outputDir }, { run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 124,
      result: { completion: { reason: 'timed-out' } },
    });
  });

  it('passes cancellation into the active attempt and saves its interrupted result', async () => {
    const controller = new AbortController();
    const run = jest.fn(async (_command, options) => {
      expect(options.signal).toBe(controller.signal);
      const stopped = new Promise<void>((resolve) => {
        options.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      controller.abort('SIGTERM');
      await stopped;
      return {
        ...reportResult(),
        termination: {
          exitCode: null,
          signal: 'SIGTERM',
          interrupted: true,
          requestedSignal: 'SIGTERM' as const,
          escalated: false,
        },
      };
    });
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, outputDir, runOptions: { signal: controller.signal } },
      { run },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 143,
      manifestSaved: true,
      result: { completion: { reason: 'interrupted' } },
    });
    expect(
      parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).termination
        .requestedSignal,
    ).toBe('SIGTERM');
  });

  it('records pre-aborted cancellation without starting any attempt', async () => {
    const controller = new AbortController();
    controller.abort('SIGINT');
    const run = jest.fn(async () => reportResult());
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 2, outputDir, runOptions: { signal: controller.signal } },
      { run },
    );
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      cliExitCode: 130,
      manifestSaved: true,
      result: { attempts: [], completion: { reason: 'interrupted' } },
    });
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toEqual(
      outcome.result,
    );
  });

  it('does not overwrite a concurrent attempt destination and retains workload failure status', async () => {
    const run = jest.fn(async () => {
      await writeFile(join(outputDir, 'run-0001.json'), 'concurrent content', { flag: 'wx' });
      return { ...reportResult(), termination: { ...reportResult().termination, exitCode: 7 } };
    });
    const outcome = await repeatCommandWithDependencies(command, { runs: 2, outputDir }, { run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 7,
      manifestSaved: true,
      result: {
        attempts: [{ file: null }],
        completion: {
          reason: 'artifact-error',
          exitCode: 7,
          error: { code: ERROR_CODES.FILE_EXISTS },
        },
      },
    });
    expect(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).toBe('concurrent content');
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toEqual(
      outcome.result,
    );
    expect((await readdir(outputDir)).some((file) => file.endsWith('.tmp'))).toBe(false);
  });

  it('preflights the next attempt before launching it and preserves earlier results', async () => {
    const run = jest.fn(async () => {
      await writeFile(join(outputDir, 'run-0002.json'), 'occupied', { flag: 'wx' });
      return reportResult();
    });
    const outcome = await repeatCommandWithDependencies(command, { runs: 3, outputDir }, { run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: true,
      result: { completion: { reason: 'artifact-error' }, attempts: [{ file: 'run-0001.json' }] },
    });
    expect(parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).durationMs).toBe(
      1000,
    );
    expect(await readFile(join(outputDir, 'run-0002.json'), 'utf8')).toBe('occupied');
  });

  it('reports an unsaved manifest and leaves completed attempts intact', async () => {
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 1, outputDir },
      {
        run: async () => {
          await writeFile(join(outputDir, 'series.json'), 'concurrent manifest', { flag: 'wx' });
          return reportResult();
        },
      },
    );
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: false,
      result: {
        completion: { reason: 'artifact-error', error: { code: ERROR_CODES.FILE_EXISTS } },
        attempts: [{ file: 'run-0001.json' }],
      },
    });
    expect(parseSeries(serializeSeries(outcome.result))).toEqual(outcome.result);
    expect(parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).durationMs).toBe(
      1000,
    );
    expect(await readFile(join(outputDir, 'series.json'), 'utf8')).toBe('concurrent manifest');
    expect((await readdir(outputDir)).some((file) => file.endsWith('.tmp'))).toBe(false);
  });

  it('records a backend failure without inventing an attempted RunResult', async () => {
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 2, outputDir },
      {
        run: async () => {
          throw new RunChartError(ERROR_CODES.PREFLIGHT, 'Backend is unavailable.');
        },
      },
    );
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: true,
      result: {
        attempts: [],
        completion: { reason: 'run-error', error: { code: ERROR_CODES.PREFLIGHT } },
      },
    });
    expect(await readdir(outputDir)).toEqual(['series.json']);
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8')).attempts).toEqual(
      [],
    );
  });

  it('rejects invalid options and existing destinations before any workload', async () => {
    const run = jest.fn(async () => reportResult());
    await expect(
      repeatCommandWithDependencies(command, { runs: 0, outputDir }, { run }),
    ).rejects.toThrow();
    await expect(
      repeatCommandWithDependencies(command, { runs: 1001, outputDir }, { run }),
    ).rejects.toThrow();
    await mkdir(outputDir);
    await expect(
      repeatCommandWithDependencies(command, { runs: 2, outputDir }, { run }),
    ).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('rejects a symlink directory and missing parents without running workloads', async () => {
    const run = jest.fn(async () => reportResult());
    await symlink(directory, outputDir, 'dir');
    await expect(
      repeatCommandWithDependencies(command, { runs: 1, outputDir }, { run }),
    ).rejects.toMatchObject({ code: ERROR_CODES.FILE_EXISTS });
    await expect(
      repeatCommandWithDependencies(
        command,
        { runs: 1, outputDir: join(directory, 'missing', 'runs') },
        { run },
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.IO });
    expect(run).not.toHaveBeenCalled();
  });

  it('honors bounded report width and rejects invalid presentation options', async () => {
    const { result } = await repeatCommandWithDependencies(
      command,
      { runs: 1, outputDir },
      { run: async () => reportResult() },
    );
    expect(
      renderSeries(result, { width: 40 })
        .split('\n')
        .every((line) => line.length <= 40),
    ).toBe(true);
    expect(() => renderSeries(result, { width: 19 })).toThrow(/width/i);
  });

  it('rounds statistics in the text report and keeps them unrounded in the manifest', async () => {
    const durations = [620.3101670000001, 620.8615419999996, 622.110959];
    const { result } = await repeatCommandWithDependencies(
      command,
      { runs: 3, outputDir },
      {
        run: async (_command, _options, _phase, index) => {
          const run = reportResult();
          const durationMs = durations[index - 1]! + 1000;
          return {
            ...run,
            durationMs,
            summary: { ...run.summary, cpuCoverageRatio: run.summary.cpuCoveredMs / durationMs },
          };
        },
      },
    );
    const report = renderSeries(result, { width: 240 });
    expect(report).toContain(
      'durationMs: median 1620.862 ms, min 1620.31 ms, max 1622.111 ms; 3 included, 0 excluded',
    );
    expect(report).not.toMatch(/\d\.\d{4,}/);
    const manifest = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
    expect(manifest.statistics.durationMs).toMatchObject({
      min: 1620.3101670000001,
      median: 1620.8615419999996,
      max: 1622.110959,
    });
  });

  it('validates saved series structure, inert filenames and recomputed statistics', async () => {
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 1, outputDir },
      { run: async () => reportResult() },
    );
    const json = serializeSeries(outcome.result);
    for (const mutate of [
      (input: Record<string, unknown>) => {
        input.schemaVersion = 2;
      },
      (input: Record<string, unknown>) => {
        input.kind = 'run';
      },
      (input: Record<string, unknown>) => {
        input.requested = { runs: 1001, warmup: 0 };
      },
      (input: Record<string, unknown>) => {
        (input.attempts as { file: string }[])[0]!.file = '../execute-me';
      },
      (input: Record<string, unknown>) => {
        (input.statistics as { durationMs: { median: number } }).durationMs.median = 2;
      },
    ]) {
      const input = JSON.parse(json) as Record<string, unknown>;
      mutate(input);
      expect(() => parseSeries(JSON.stringify(input))).toThrow();
    }
    expect(
      parseSeries(JSON.stringify({ ...outcome.result, args: ['private'] })),
    ).not.toHaveProperty('args');
  });

  it('rejects a saved manifest that replaces a workload failure status', async () => {
    const { result } = await repeatCommandWithDependencies(
      command,
      { runs: 2, outputDir },
      {
        run: async () => ({
          ...reportResult(),
          termination: { ...reportResult().termination, exitCode: 7 },
        }),
      },
    );
    expect(() =>
      parseSeries(
        JSON.stringify({ ...result, completion: { reason: 'interrupted', exitCode: 143 } }),
      ),
    ).toThrow(/failed workload/);
    expect(() =>
      parseSeries(
        JSON.stringify({
          ...result,
          completion: {
            reason: 'artifact-error',
            exitCode: 1,
            error: { code: ERROR_CODES.IO, message: 'Cannot save.' },
          },
        }),
      ),
    ).toThrow(/preserve workload/);
  });
});

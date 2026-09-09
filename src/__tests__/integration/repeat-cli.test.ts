import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseResult } from '@services/serialization/parse';
import { parseSeries } from '@services/series/serialize';

import {
  cleanupPids,
  commandArgs,
  isAlive,
  runCli,
  startCli,
  waitForOutput,
  waitUntil,
} from './helpers';

describe('explicit repeated CLI workloads', () => {
  let directory: string;
  let outputDir: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-repeat-cli-'));
    outputDir = join(directory, 'results');
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('saves ordered attempts and shows inert series text/JSON while rejecting sample operations', async () => {
    const result = await runCli([
      'repeat',
      '--runs',
      '2',
      '--warmup',
      '1',
      '--output-dir',
      outputDir,
      '--width',
      '80',
      '--live',
      ...commandArgs('echo', '--help', 'literal argument'),
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual(
      Array(3).fill('["--help","literal argument"]'),
    );
    expect(result.stderr).not.toContain('\r');
    expect(result.stderr).toContain('2 measured / 2 requested');
    expect((await stat(outputDir)).mode & 0o777).toBe(0o700);
    const path = join(outputDir, 'series.json');
    const manifest = parseSeries(await readFile(path, 'utf8'));
    expect(manifest.completion.reason).toBe('completed');
    expect(manifest.attempts.map(({ file }) => file)).toEqual([
      'warmup-0001.json',
      'run-0001.json',
      'run-0002.json',
    ]);
    for (const attempt of manifest.attempts) {
      const run = parseResult(await readFile(join(outputDir, attempt.file!), 'utf8'));
      expect(run.termination.exitCode).toBe(0);
      expect((await stat(join(outputDir, attempt.file!))).mode & 0o777).toBe(0o600);
    }
    const shown = await runCli(['show', path, '--width', '40']);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain('run-chart series');
    expect(
      Math.max(
        ...shown.stdout
          .trimEnd()
          .split('\n')
          .map((line) => line.length),
      ),
    ).toBeLessThanOrEqual(40);
    const json = await runCli(['show', path, '--format', 'json']);
    expect(json.code).toBe(0);
    expect(parseSeries(json.stdout)).toEqual(manifest);
    for (const args of [
      ['show', path, '--format', 'csv'],
      ['compare', path, path],
    ]) {
      const unsupported = await runCli(args);
      expect(unsupported.code).toBe(2);
      expect(unsupported.stdout).toBe('');
      expect(unsupported.stderr).toContain('run-0001.json');
    }
  });

  it('shares stdin once across attempts without replaying the input', async () => {
    const result = await runCli(
      ['repeat', '--runs', '2', '--output-dir', outputDir, ...commandArgs('stdin')],
      'one input\n',
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('one input\n');
    expect(
      parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8')).attempts,
    ).toHaveLength(2);
  });

  it('preserves failure status and completed files without starting another attempt', async () => {
    const marker = join(directory, 'count');
    const script = `const fs = require('node:fs'); const p = process.argv[1]; const n = fs.existsSync(p) ? Number(fs.readFileSync(p)) + 1 : 1; fs.writeFileSync(p, String(n)); process.exitCode = n === 2 ? 7 : 0;`;
    const result = await runCli([
      'repeat',
      '--runs',
      '3',
      '--output-dir',
      outputDir,
      '--quiet-child',
      '--',
      process.execPath,
      '-e',
      script,
      marker,
    ]);
    expect(result.code).toBe(7);
    expect(await readFile(marker, 'utf8')).toBe('2');
    const series = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
    expect(series.completion).toEqual({ reason: 'run-failed', exitCode: 7 });
    expect(series.statistics.durationMs).toMatchObject({ count: 1, excluded: 1 });
    expect(await readdir(outputDir)).toEqual(['run-0001.json', 'run-0002.json', 'series.json']);
  });

  it('rejects an existing directory before starting any command', async () => {
    const result = await runCli([
      'repeat',
      '--runs',
      '1',
      '--output-dir',
      directory,
      ...commandArgs('touch', join(directory, 'must-not-exist')),
    ]);
    expect(result.code).toBe(1);
    expect(await readdir(directory)).toEqual([]);
  });

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'saves a partial manifest and shuts down the owned attempt on %s',
    async (signal) => {
      const running = startCli([
        'repeat',
        '--runs',
        '3',
        '--output-dir',
        outputDir,
        ...commandArgs('signal'),
      ]);
      let pid: number | undefined;
      try {
        await waitForOutput(running, /ready \d+/, 'repeat signal fixture readiness');
        pid = Number(/ready (\d+)/.exec(running.stdout())?.[1]);
        expect(running.child.kill(signal)).toBe(true);
        const result = await running.done;
        const expectedCode = signal === 'SIGINT' ? 130 : 143;
        expect(result.code).toBe(expectedCode);
        const manifest = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
        expect(manifest.attempts).toHaveLength(1);
        expect(manifest.completion).toEqual({ reason: 'interrupted', exitCode: expectedCode });
        const attempt = parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8'));
        expect(attempt.termination).toMatchObject({
          requestedSignal: signal,
          interrupted: true,
          escalated: false,
          exitCode: 0,
        });
        await waitUntil(async () => !(await isAlive(pid!)), 'repeated workload shutdown');
      } finally {
        running.child.kill('SIGKILL');
        if (pid) await cleanupPids([pid]);
        await running.done.catch(() => {});
      }
    },
  );
});

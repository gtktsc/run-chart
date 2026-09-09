import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { parseResult, serializeResult } from '@run-chart';
import { reportResult } from '@fixtures/report-result';

import { commandArgs, runCli } from './helpers';

describe('extended compiled commands', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-extended-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  it('runs in requested cwd but writes a relative artifact from caller cwd', async () => {
    const file = join(directory, 'result.json');
    const result = await runCli([
      'run',
      '--cwd',
      directory,
      '--summary',
      '--output',
      relative(process.cwd(), file),
      '--',
      process.execPath,
      '-e',
      'process.stdout.write(process.cwd())',
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(await realpath(directory));
    expect(result.stderr).toContain('RSS');
    expect(result.stderr).not.toContain('Elapsed (s)');
    const json = await readFile(file, 'utf8');
    expect(json).not.toContain(directory);
    expect(parseResult(json).termination.exitCode).toBe(0);
  });
  it('keeps a normal child status when timeout is not reached', async () => {
    const result = await runCli(['run', '--timeout', '5000', ...commandArgs('exit', '7')]);
    expect(result.code).toBe(7);
  });
  it('exports validated old JSON and CSV, and compares without running labels', async () => {
    const file = join(directory, 'saved.json');
    const saved = reportResult();
    await writeFile(file, serializeResult(saved));
    const json = await runCli(['show', file, '--format', 'json']);
    expect(json.code).toBe(0);
    expect(parseResult(json.stdout)).toEqual(saved);
    expect(json.stderr).toBe('');
    const csv = await runCli(['show', file, '--format', 'csv']);
    expect(csv.code).toBe(0);
    expect(csv.stdout).toMatch(/^elapsed_ms,interval_ms,/);
    expect(csv.stdout).not.toContain(saved.commandLabel);
    const comparison = await runCli(['compare', file, file]);
    expect(comparison.code).toBe(0);
    expect(comparison.stdout).toContain('Baseline');
    expect(comparison.stderr).toBe('');
  });
  it('offers command help and a native doctor check', async () => {
    for (const command of ['run', 'show', 'compare', 'doctor']) {
      const result = await runCli([command, '-h']);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('Usage:');
    }
    const doctor = await runCli(['doctor']);
    expect(doctor.code).toBe(0);
    expect(doctor.stdout).toContain('ready');
    expect(doctor.stderr).toBe('');
  });
  it('exports only retained CSV rows and warns about evicted history on stderr', async () => {
    const file = join(directory, 'tail.json');
    const saved = reportResult();
    const samples = saved.samples.slice(-2);
    await writeFile(
      file,
      serializeResult({
        ...saved,
        samples,
        measurement: { ...saved.measurement, maxSamples: 2 },
        history: {
          collected: saved.samples.length,
          retained: 2,
          dropped: saved.samples.length - 2,
          fromElapsedMs: samples[0]!.elapsedMs,
          toElapsedMs: samples[1]!.elapsedMs,
        },
      }),
    );
    const csv = await runCli(['show', file, '--format', 'csv']);
    expect(csv.code).toBe(0);
    expect(csv.stdout.trimEnd().split('\n')).toHaveLength(3);
    expect(csv.stderr).toContain(`${saved.samples.length - 2} earlier samples were dropped`);
    expect(csv.stdout).not.toContain('dropped');
  });
});

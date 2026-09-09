import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunResult } from '@model';

import { commandArgs, runCli } from './helpers';

describe('compiled CLI', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-cli-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('preserves literal argument boundaries and separates stdout from report and child stderr', async () => {
    const marker = join(directory, 'must-not-exist');
    const args = [
      'two words',
      '--help',
      '--',
      '$HOME',
      `$(touch ${marker})`,
      '`echo injected`',
      '; echo injected',
      '*',
      '',
    ];
    const result = await runCli(commandArgs('echo', ...args));
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify(args)}\n`);
    expect(result.stderr).toContain('child-stderr');
    expect(result.stderr).toContain('RSS');
    expect(result.stderr).not.toMatch(/\u001b/);
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('passes piped stdin unchanged', async () => {
    const input = 'first line\nsecond line\n';
    const result = await runCli(commandArgs('stdin'), input);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(input);
  });

  it.each([0, 7])(
    'returns child exit %i and handles exit before a sampling interval',
    async (exitCode) => {
      const output = join(directory, 'result.json');
      const result = await runCli([
        '--interval',
        '60000',
        '--output',
        output,
        ...commandArgs('exit', String(exitCode)),
      ]);
      expect(result.code).toBe(exitCode);
      const saved = JSON.parse(await readFile(output, 'utf8')) as RunResult;
      expect(saved.termination.exitCode).toBe(exitCode);
      expect(saved.durationMs).toBeGreaterThanOrEqual(0);
      expect(saved.durationMs).toBeLessThan(60000);
      expect(saved.samples.every((sample) => sample.observedCpuPercent === null)).toBe(true);
    },
  );

  it('returns 127 for an unavailable program', async () => {
    const result = await runCli(['--', join(directory, 'missing-program')]);
    expect(result.code).toBe(127);
    expect(result.stdout).toBe('');
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it('returns 126 for a non-executable file', async () => {
    const program = join(directory, 'not-executable');
    await writeFile(program, '#!/bin/sh\nexit 0\n');
    await chmod(program, 0o600);
    const result = await runCli(['--', program]);
    expect(result.code).toBe(126);
  });

  it.each(
    [
      [],
      ['--unknown'],
      ['--interval', '99'],
      ['--interval', '60001'],
      ['--interval', 'NaN'],
      ['--interval', '100.5'],
      ['--max-samples', '1'],
      ['--max-samples', '100001'],
      ['--width', '19'],
      ['--width', '241'],
    ].map((options) => ({ options })),
  )('rejects invalid arguments $options before executing', async ({ options }) => {
    const args =
      options.length === 0
        ? []
        : [...options, ...commandArgs('touch', join(directory, 'executed'))];
    const result = await runCli(args);
    expect(result.code).toBe(2);
    expect(await readdir(directory)).toEqual([]);
  });

  it('supports help and version without running a command', async () => {
    const help = await runCli(['--help']);
    const version = await runCli(['--version']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('run-chart');
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('writes private JSON without execution details and quiets only the child', async () => {
    const output = join(directory, 'result.json');
    const secret = 'private-argument-value';
    const result = await runCli([
      '--quiet-child',
      '--output',
      output,
      '--label',
      'safe\u001b[31m label',
      ...commandArgs('echo', secret),
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain('child-stderr');
    expect(result.stderr).toContain('RSS');
    expect(result.stderr).not.toMatch(/\u001b/);
    const json = await readFile(output, 'utf8');
    const saved = JSON.parse(json) as RunResult;
    expect(saved.schemaVersion).toBe(1);
    expect(json).not.toContain(secret);
    expect(json).not.toContain(directory);
    expect(json).not.toContain('child-stderr');
    expect(saved).not.toHaveProperty('env');
    expect(saved).not.toHaveProperty('cwd');
    expect(saved).not.toHaveProperty('args');
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(['result.json']);
  });

  it.each([0, 7])(
    'rejects existing output before starting a child that would exit %i',
    async (childCode) => {
      const output = join(directory, 'existing.json');
      await writeFile(output, 'existing content');
      const result = await runCli(['--output', output, ...commandArgs('exit', String(childCode))]);
      expect(result.code).toBe(1);
      expect(await readFile(output, 'utf8')).toBe('existing content');
      expect(await readdir(directory)).toEqual(['existing.json']);
    },
  );

  it('shows saved JSON on stdout without executing its public label', async () => {
    const output = join(directory, 'result.json');
    const marker = join(directory, 'must-not-exist');
    expect(
      (
        await runCli([
          '--output',
          output,
          '--label',
          `touch ${marker}`,
          ...commandArgs('exit', '0'),
        ])
      ).code,
    ).toBe(0);
    const shown = await runCli(['show', output, '--compact', '--no-color']);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain('RSS');
    expect(shown.stdout).not.toMatch(/\u001b/);
    expect(shown.stderr).toBe('');
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports invalid or unsupported JSON without stdout', async () => {
    const output = join(directory, 'invalid.json');
    await writeFile(output, '{"schemaVersion": 2}');
    const result = await runCli(['show', output]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.length).toBeGreaterThan(0);
  });
});

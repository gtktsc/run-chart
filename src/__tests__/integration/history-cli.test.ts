import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { reportResult } from '@fixtures/report-result';
import type { HistoryEntry } from '@model/history';
import { serializeResult } from '@services/serialization/serialize';

import { commandArgs, isAlive, runCli } from './helpers';

describe('managed history CLI workflow', () => {
  let directory: string;
  let historyDir: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-history-native-'));
    historyDir = join(directory, 'history');
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const list = async (args: string[] = []): Promise<HistoryEntry[]> => {
    const result = await runCli([
      'history',
      'list',
      '--history-dir',
      historyDir,
      '--format',
      'json',
      ...args,
    ]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    return JSON.parse(result.stdout) as HistoryEntry[];
  };

  it('imports, queries, exports, shows and compares self-contained captures after source deletion', async () => {
    const result = { ...reportResult(), commandLabel: 'build, "quoted"\r\nnext' };
    const path = join(directory, 'original.json');
    await writeFile(path, serializeResult(result));
    const imported = await runCli(['history', 'import', path, '--history-dir', historyDir]);
    expect(imported.code).toBe(0);
    expect(imported.stderr).toBe('');
    const rows = await list(['--label', result.commandLabel]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      commandLabel: result.commandLabel,
      averageCpuPercent: 160,
      samplesRetained: 5,
    });
    await rm(path);
    const shown = await runCli([
      'history',
      'show',
      rows[0]!.id,
      '--history-dir',
      historyDir,
      '--format',
      'json',
    ]);
    expect(shown.code).toBe(0);
    expect(JSON.parse(shown.stdout)).toEqual(result);
    const csv = await runCli([
      'history',
      'list',
      '--history-dir',
      historyDir,
      '--format',
      'csv',
      '--columns',
      'id,durationMs',
    ]);
    expect(csv.code).toBe(0);
    expect(csv.stdout).toContain('id,durationMs\n');
    expect(csv.stdout.trimEnd().split('\n')).toHaveLength(2);
    const compared = await runCli([
      'history',
      'compare',
      rows[0]!.id,
      rows[0]!.id,
      '--history-dir',
      historyDir,
      '--format',
      'json',
    ]);
    expect(compared.code).toBe(0);
    expect(JSON.parse(compared.stdout)).toHaveProperty('check.exitCode', 0);
    const rebuilt = await runCli(['history', 'rebuild', '--history-dir', historyDir]);
    expect(rebuilt.code).toBe(0);
    expect(await list()).toEqual(rows);
  });

  it('captures a native run and full timeline without requiring an explicit JSON output', async () => {
    const timeline = join(directory, 'full.ndjson');
    const capture = await runCli([
      'run',
      '--history-dir',
      historyDir,
      '--timeline',
      timeline,
      '--interval',
      '100',
      '--summary',
      '--quiet-child',
      '--label',
      'saved native run',
      ...commandArgs('cpu', '350'),
    ]);
    expect(capture.code).toBe(0);
    expect(capture.stdout).toBe('');
    const rows = await list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'run', commandLabel: 'saved native run', exitCode: 0 });
    expect(rows[0]!.timeline).not.toBeNull();
    await rm(timeline);
    const exported = await runCli([
      'history',
      'show',
      rows[0]!.id,
      '--history-dir',
      historyDir,
      '--timeline',
      '--format',
      'csv',
    ]);
    expect(exported.code).toBe(0);
    expect(exported.stdout).toContain('elapsed_ms,interval_ms,cpu_percent');
    expect(exported.stdout.trim().split('\n')).toHaveLength(rows[0]!.samplesCollected + 1);
    expect((await stat(join(historyDir, rows[0]!.artifact))).mode & 0o777).toBe(0o600);
  });

  it('preserves failed workload exit status and archives its evidence', async () => {
    const result = await runCli([
      'run',
      '--history-dir',
      historyDir,
      '--summary',
      ...commandArgs('exit', '7'),
    ]);
    expect(result.code).toBe(7);
    const rows = await list();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.exitCode).toBe(7);
  });

  it('keeps repeated-run membership and IDs through source deletion and rebuild', async () => {
    const outputDir = join(directory, 'series');
    const captured = await runCli([
      'repeat',
      '--runs',
      '2',
      '--warmup',
      '1',
      '--output-dir',
      outputDir,
      '--history-dir',
      historyDir,
      '--quiet-child',
      '--summary',
      ...commandArgs('echo'),
    ]);
    expect(captured.code).toBe(0);
    const rows = await list(['--ascending']);
    expect(rows.map(({ phase }) => phase)).toEqual(['warmup', 'measured', 'measured']);
    expect(new Set(rows.map(({ seriesId }) => seriesId)).size).toBe(1);
    expect(rows[0]!.seriesId).not.toBeNull();
    expect(await list(['--phase', 'measured'])).toHaveLength(2);
    await rm(outputDir, { recursive: true });
    await rm(join(historyDir, 'runs.csv'));
    const rebuilt = await runCli(['history', 'rebuild', '--history-dir', historyDir]);
    expect(rebuilt.code).toBe(0);
    expect((await list(['--ascending'])).map(({ id }) => id)).toEqual(rows.map(({ id }) => id));
    expect(
      (
        await runCli([
          'history',
          'show',
          rows[0]!.id,
          '--history-dir',
          historyDir,
          '--format',
          'json',
        ])
      ).code,
    ).toBe(0);
  });

  it('preflights overlapping paths before starting the child', async () => {
    const marker = join(directory, 'must-not-exist');
    const result = await runCli([
      'run',
      '--history-dir',
      historyDir,
      '--output',
      join(historyDir, 'result.json'),
      ...commandArgs('touch', marker),
    ]);
    expect(result.code).toBe(2);
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('archives a bounded observation while leaving its target running', async () => {
    const target: ChildProcess = spawn(
      process.execPath,
      ['-e', 'console.log("ready");setInterval(()=>{},100)'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        target.stdout!.once('data', () => resolve());
        target.once('error', reject);
      });
      const observed = await runCli([
        'attach',
        '--pid',
        String(target.pid),
        '--duration',
        '300',
        '--interval',
        '100',
        '--history-dir',
        historyDir,
        '--summary',
      ]);
      expect(observed.code).toBe(0);
      expect(await isAlive(target.pid!)).toBe(true);
      const rows = await list(['--kind', 'observation']);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        kind: 'observation',
        exitCode: null,
        observationReason: 'duration-elapsed',
      });
      const saved = JSON.parse(await readFile(join(historyDir, rows[0]!.artifact), 'utf8'));
      expect(saved).not.toHaveProperty('termination');
    } finally {
      if (target.exitCode === null && target.signalCode === null) {
        const ended = new Promise((resolve) => {
          target.once('close', resolve);
        });
        target.kill('SIGKILL');
        await ended;
      }
    }
  });
});

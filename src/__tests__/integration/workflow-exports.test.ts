import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { reportResult } from '@fixtures/report-result';
import { serializeResult } from '@services/serialization/serialize';

import { runCli } from './helpers';

describe('saved workflow exports', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-workflows-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  it('exports structured comparison and checks only explicit budgets', async () => {
    const baseline = reportResult();
    const candidate = {
      ...baseline,
      durationMs: 2000,
      summary: { ...baseline.summary, cpuCoverageRatio: baseline.summary.cpuCoveredMs / 2000 },
    };
    const before = join(directory, 'before.json');
    const after = join(directory, 'after.json');
    await writeFile(before, serializeResult(baseline));
    await writeFile(after, serializeResult(candidate));
    const ordinary = await runCli(['compare', before, after, '--format', 'json']);
    expect(ordinary.code).toBe(0);
    const data = JSON.parse(ordinary.stdout);
    expect(data.kind).toBe('comparison');
    expect(data.baseline).not.toHaveProperty('samples');
    const gate = await runCli([
      'compare',
      before,
      after,
      '--check',
      '--max-duration-increase-ms',
      '100',
      '--format',
      'json',
    ]);
    expect(gate.code).toBe(3);
    expect(JSON.parse(gate.stdout).check.status).toBe('regression');
    const unavailable = await runCli([
      'compare',
      before,
      after,
      '--check',
      '--max-cpu-increase-ms',
      '1',
    ]);
    expect(unavailable.code).toBe(4);
    expect((await runCli(['compare', before, after, '--format', 'markdown'])).stdout).toContain(
      '|',
    );
    const invalid = await runCli(['compare', before, after, '--check']);
    expect(invalid.code).toBe(2);
    expect(invalid.stdout).toBe('');
  });
  it('retains and exports the full timeline after the JSON tail has evicted early samples', async () => {
    const timeline = join(directory, 'history.data');
    const output = join(directory, 'tail.json');
    const measured = await runCli([
      '--interval',
      '100',
      '--max-samples',
      '2',
      '--top-processes',
      '2',
      '--timeline',
      timeline,
      '--output',
      output,
      '--',
      process.execPath,
      '-e',
      'const data=Buffer.alloc(1024*1024,1);setTimeout(()=>process.stdout.write(String(data[0])),700)',
    ]);
    expect(measured.code).toBe(0);
    const tail = JSON.parse(await readFile(output, 'utf8'));
    expect(tail.history.dropped).toBeGreaterThan(0);
    const csv = await runCli(['show', timeline, '--format', 'csv']);
    expect(csv.code).toBe(0);
    expect(csv.stdout.trimEnd().split('\n')).toHaveLength(tail.history.collected + 1);
    const report = await runCli(['show', timeline, '--compact']);
    expect(report.code).toBe(0);
    expect(report.stdout).toContain('entire observation window');
    expect(report.stdout).toContain('peak observed at');
    expect((await runCli(['compare', output, timeline])).code).toBe(0);
    const partial = join(directory, 'partial.data');
    const lines = (await readFile(timeline, 'utf8')).trimEnd().split('\n');
    await writeFile(partial, `${lines.slice(0, -1).join('\n')}\n`);
    const rejected = await runCli(['show', partial, '--format', 'csv']);
    expect(rejected.code).toBe(1);
    expect(rejected.stdout).toBe('');
  });
});

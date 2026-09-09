import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCli } from './helpers';

describe('prepared artifacts and direct child logs', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-artifact-native-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  it('does not execute a workload when the requested output cannot be saved', async () => {
    const marker = join(directory, 'marker');
    const existing = join(directory, 'existing.json');
    await writeFile(existing, 'keep');
    for (const output of [existing, join(directory, 'missing/result.json')]) {
      const result = await runCli([
        '--output',
        output,
        '--',
        process.execPath,
        '-e',
        'require("node:fs").writeFileSync(process.argv[1],"executed")',
        marker,
      ]);
      expect(result.code).toBe(1);
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(result.stderr).not.toContain('Duration:');
    }
  });
  it('records exact child streams with quiet-child, preserves stdin and nonzero status', async () => {
    const stdout = join(directory, 'out.log');
    const stderr = join(directory, 'err.log');
    const result = await runCli(
      [
        '--quiet-child',
        '--child-stdout',
        stdout,
        '--child-stderr',
        stderr,
        '--',
        process.execPath,
        '-e',
        'process.stdin.pipe(process.stdout);process.stderr.write("failure details\\n");process.exitCode=7',
      ],
      'input\n',
    );
    expect(result.code).toBe(7);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain('failure details');
    expect(await readFile(stdout, 'utf8')).toBe('input\n');
    expect(await readFile(stderr, 'utf8')).toBe('failure details\n');
    expect((await stat(stdout)).mode & 0o777).toBe(0o600);
  });
  it('preserves child failure and a concurrent destination created after preflight', async () => {
    const output = join(directory, 'race.json');
    const result = await runCli([
      '--output',
      output,
      '--',
      process.execPath,
      '-e',
      'require("node:fs").writeFileSync(process.argv[1],"other writer");process.exitCode=7',
      output,
    ]);
    expect(result.code).toBe(7);
    expect(result.stderr).toContain('ERR_RUN_CHART_FILE_EXISTS');
    expect(await readFile(output, 'utf8')).toBe('other writer');
    expect(await readdir(directory)).toEqual(['race.json']);
  });
});

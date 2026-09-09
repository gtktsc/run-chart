import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { prepareTextFile } from '@services/serialization/files';

describe('artifact preparation before execution', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-prepared-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('prepares privately without publishing and removes an unused reservation', async () => {
    const destination = join(directory, 'result.json');
    const output = await prepareTextFile(destination);
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect((await stat(join(directory, files[0]!))).mode & 0o777).toBe(0o600);
    await output.dispose();
    await output.dispose();
    expect(await readdir(directory)).toEqual([]);
  });

  it('rejects existing, dangling symlink and missing-directory destinations', async () => {
    const existing = join(directory, 'existing');
    await writeFile(existing, 'keep');
    const dangling = join(directory, 'dangling');
    await symlink(join(directory, 'absent'), dangling);
    for (const path of [existing, dangling])
      await expect(prepareTextFile(path)).rejects.toMatchObject({
        code: 'ERR_RUN_CHART_FILE_EXISTS',
      });
    await expect(prepareTextFile(join(directory, 'missing/result'))).rejects.toMatchObject({
      code: 'ERR_RUN_CHART_IO',
    });
    expect(await readFile(existing, 'utf8')).toBe('keep');
    expect((await readdir(directory)).sort()).toEqual(['dangling', 'existing']);
  });

  it('publishes complete text and preserves a destination created after preflight', async () => {
    const destination = join(directory, 'result');
    const output = await prepareTextFile(destination);
    await writeFile(destination, 'concurrent writer');
    await expect(output.publish('new data')).rejects.toMatchObject({
      code: 'ERR_RUN_CHART_FILE_EXISTS',
    });
    await output.dispose();
    expect(await readFile(destination, 'utf8')).toBe('concurrent writer');
    const other = await prepareTextFile(join(directory, 'other'));
    await other.publish('complete\n');
    await other.dispose();
    expect(await readFile(join(directory, 'other'), 'utf8')).toBe('complete\n');
    expect((await readdir(directory)).sort()).toEqual(['other', 'result']);
  });
});

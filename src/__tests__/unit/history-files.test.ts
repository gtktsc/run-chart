import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { replaceCatalog, withCatalogLock } from '@services/history/catalog-files';
import { prepareStoreDirectory, readStoreText, storePath } from '@services/history/filesystem';

describe('private history files', () => {
  let temporary: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'run-chart-history-files-'));
  });
  afterEach(async () => {
    await rm(temporary, { recursive: true, force: true });
  });

  it('creates a private store and rejects workload output inside it', async () => {
    const directory = join(temporary, 'history');
    await prepareStoreDirectory(directory);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    await expect(
      prepareStoreDirectory(directory, [join(directory, 'runs.csv')]),
    ).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
    });
  });

  it('rejects symlink stores, referenced paths, and traversal', async () => {
    const directory = await prepareStoreDirectory(join(temporary, 'history'));
    await symlink(directory, join(temporary, 'alias'));
    await expect(prepareStoreDirectory(join(temporary, 'alias'))).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    await symlink(join(temporary, 'outside'), join(directory, 'escape'));
    await expect(storePath(directory, 'escape/data.json')).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    await expect(storePath(directory, '../outside')).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });

  it('rejects invalid UTF-8, directories, and symlink files', async () => {
    const directory = await prepareStoreDirectory(join(temporary, 'history'));
    const file = join(directory, 'runs.csv');
    await writeFile(file, Buffer.from([0xff]), { mode: 0o600 });
    await expect(readStoreText(file)).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    await expect(readStoreText(directory)).rejects.toMatchObject({ code: ERROR_CODES.IO });
    await symlink(file, join(directory, 'alias.csv'));
    await expect(readStoreText(join(directory, 'alias.csv'))).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
  });

  it('serializes overlapping updates and publishes complete private catalogs', async () => {
    const directory = await prepareStoreDirectory(join(temporary, 'history'));
    await replaceCatalog(directory, '0');
    const update = () =>
      withCatalogLock(directory, async () => {
        const current = Number(await readStoreText(join(directory, 'runs.csv')));
        await replaceCatalog(directory, String(current + 1));
      });
    await Promise.all([update(), update(), update()]);
    expect(await readFile(join(directory, 'runs.csv'), 'utf8')).toBe('3');
    expect((await stat(join(directory, 'runs.csv'))).mode & 0o777).toBe(0o600);
    await expect(stat(join(directory, '.history.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('releases its lock when an update fails and keeps the previous catalog', async () => {
    const directory = await prepareStoreDirectory(join(temporary, 'history'));
    await replaceCatalog(directory, 'previous');
    await expect(
      withCatalogLock(directory, async () => {
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    expect(await readFile(join(directory, 'runs.csv'), 'utf8')).toBe('previous');
    await withCatalogLock(directory, async () => replaceCatalog(directory, 'next'));
    expect(await readFile(join(directory, 'runs.csv'), 'utf8')).toBe('next');
  });
});

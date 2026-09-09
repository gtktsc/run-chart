import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { saveHistorySeries as savePublicHistorySeries } from '@run-chart';
import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import type { HistorySaveOptions } from '@model/history';
import { archiveMeasurement } from '@services/history/archive';
import { addCatalogEntries } from '@services/history/catalog';
import { withCatalogLock } from '@services/history/catalog-files';
import { encodeHistoryCatalog } from '@services/history/codec';
import { openStoreDirectory, prepareStoreDirectory } from '@services/history/filesystem';
import {
  importHistoryArtifact,
  listHistory,
  prepareHistoryDirectory,
  readHistoryResult,
  rebuildHistory,
  resolveHistoryArtifact,
  saveHistoryResult,
} from '@services/history/store';
import { repeatCommandWithDependencies } from '@services/series/run';

jest.mock(
  '@services/history/csv',
  () => jest.requireActual('@fixtures/history-csv').historyCsvTestModule,
);

const filesystem = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
const realOpen = filesystem.open;
const failure = (code: string) => Object.assign(new Error(`injected ${code}`), { code });

describe('history filesystem fault boundaries', () => {
  let temporary: string;
  let directory: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'run-chart-history-faults-'));
    directory = join(temporary, 'history');
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(temporary, { recursive: true, force: true });
  });

  it('rejects nonprivate stores without changing their permissions or contents', async () => {
    await mkdir(directory, { mode: 0o755 });
    await writeFile(join(directory, 'keep'), 'other data');
    await expect(prepareHistoryDirectory(directory)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    expect((await stat(directory)).mode & 0o777).toBe(0o755);
    expect(await readdir(directory)).toEqual(['keep']);
    await expect(openStoreDirectory(join(temporary, 'missing'))).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
  });

  it('rejects existing files and invalid paths before creating history', async () => {
    const file = join(temporary, 'existing.json');
    await writeFile(file, 'preserve');
    await expect(prepareHistoryDirectory(file)).rejects.toMatchObject({ code: ERROR_CODES.IO });
    expect(await readFile(file, 'utf8')).toBe('preserve');
    for (const invalid of ['', '\0', null] as const) {
      await expect(prepareStoreDirectory(invalid as unknown as string)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_ARGUMENT,
      });
      await expect(openStoreDirectory(invalid as unknown as string)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_ARGUMENT,
      });
    }
    await expect(prepareStoreDirectory(directory, [''])).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
    });
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects output ancestors and symlink aliases before creating overlapping history', async () => {
    const parentAlias = join(temporary, 'parent-alias');
    await symlink(temporary, parentAlias);
    await expect(prepareStoreDirectory(directory, [parentAlias])).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
    });
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    await prepareStoreDirectory(directory);
    const historyAlias = join(temporary, 'history-alias');
    await symlink(directory, historyAlias);
    await expect(
      prepareStoreDirectory(directory, [join(historyAlias, 'new', 'capture.json')]),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_ARGUMENT });
    await expect(
      prepareStoreDirectory(join(parentAlias, 'history'), [join(directory, 'capture.json')]),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_ARGUMENT });
    expect(await readdir(directory)).toEqual([]);
  });

  it('times out without deleting another writer lock or modifying its catalog', async () => {
    await prepareHistoryDirectory(directory);
    const previous = await readFile(join(directory, 'runs.csv'));
    const lock = join(directory, '.history.lock');
    await writeFile(lock, 'another active writer', { mode: 0o600 });
    await expect(
      withCatalogLock(directory, async () => writeFile(join(directory, 'unexpected'), 'bad')),
    ).rejects.toThrow('History is locked');
    expect(await readFile(lock, 'utf8')).toBe('another active writer');
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(previous);
    await expect(stat(join(directory, 'unexpected'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not unlink a lock replaced by another owner while the update finishes', async () => {
    await prepareStoreDirectory(directory);
    const lock = join(directory, '.history.lock');
    await withCatalogLock(directory, async () => {
      await unlink(lock);
      await writeFile(lock, 'replacement owner', { mode: 0o600 });
    });
    expect(await readFile(lock, 'utf8')).toBe('replacement owner');
  });

  it('classifies lock creation failure without modifying saved evidence', async () => {
    const entry = await saveHistoryResult(directory, reportResult());
    const previous = await readFile(join(directory, 'runs.csv'));
    jest.spyOn(filesystem, 'open').mockImplementation(async (path, flags, mode) => {
      if (String(path).endsWith('.history.lock')) throw failure('EACCES');
      return realOpen(path, flags, mode);
    });
    await expect(addCatalogEntries(directory, [entry])).rejects.toMatchObject({
      code: ERROR_CODES.IO,
      cause: { code: 'EACCES' },
    });
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(previous);
    expect((await readdir(directory)).filter((name) => name.startsWith('.'))).toEqual([]);
  });

  it('closes an acquired descriptor when lock identity inspection fails', async () => {
    await prepareStoreDirectory(directory);
    let acquired: Awaited<ReturnType<typeof realOpen>> | undefined;
    jest.spyOn(filesystem, 'open').mockImplementation(async (path, flags, mode) => {
      const file = await realOpen(path, flags, mode);
      if (String(path).endsWith('.history.lock')) {
        acquired = file;
        jest.spyOn(file, 'stat').mockRejectedValueOnce(failure('EIO'));
      }
      return file;
    });
    try {
      await expect(withCatalogLock(directory, async () => undefined)).rejects.toThrow();
      expect(acquired?.fd).toBe(-1);
    } finally {
      await acquired?.close();
    }
  });

  it.each(['write', 'sync', 'rename', 'directory-sync'] as const)(
    'keeps a complete catalog and recoverable capture after %s fails',
    async (point) => {
      const first = await saveHistoryResult(directory, reportResult());
      const second = await archiveMeasurement(directory, {
        ...reportResult(),
        commandLabel: 'new capture',
      });
      const previous = await readFile(join(directory, 'runs.csv'), 'utf8');
      const next = await encodeHistoryCatalog([first, second]);
      const diskError = failure('ENOSPC');
      if (point === 'rename') jest.spyOn(filesystem, 'rename').mockRejectedValueOnce(diskError);
      else {
        jest.spyOn(filesystem, 'open').mockImplementation(async (path, flags, mode) => {
          const file = await realOpen(path, flags, mode);
          if (String(path).includes('.catalog-')) {
            if (point === 'write') {
              const write = file.writeFile.bind(file);
              jest.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
                await write('incomplete staged catalog');
                throw diskError;
              });
            }
            if (point === 'sync') jest.spyOn(file, 'sync').mockRejectedValueOnce(diskError);
          }
          if (point === 'directory-sync' && String(path) === directory)
            jest.spyOn(file, 'sync').mockRejectedValueOnce(diskError);
          return file;
        });
      }
      await expect(addCatalogEntries(directory, [second])).rejects.toMatchObject({
        code: ERROR_CODES.IO,
        cause: { code: 'ENOSPC' },
      });
      jest.restoreAllMocks();
      expect(await readFile(join(directory, 'runs.csv'), 'utf8')).toBe(
        point === 'directory-sync' ? next : previous,
      );
      expect((await readdir(directory)).filter((name) => name.startsWith('.'))).toEqual([]);
      const recovered = await rebuildHistory(directory);
      expect(recovered.map(({ id }) => id).sort()).toEqual([first.id, second.id].sort());
      expect(await readHistoryResult(directory, second.id)).toEqual({
        ...reportResult(),
        commandLabel: 'new capture',
      });
    },
  );

  it('rejects unsupported catalogs before archive mutation and preserves raw backup on rebuild', async () => {
    const entry = await saveHistoryResult(directory, reportResult());
    const catalog = await readFile(join(directory, 'runs.csv'), 'utf8');
    const unsupported = catalog.replace('\n1,', '\n2,');
    await writeFile(join(directory, 'runs.csv'), unsupported);
    await expect(
      saveHistoryResult(directory, { ...reportResult(), commandLabel: 'not saved' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.SCHEMA_VERSION });
    expect(await readdir(join(directory, 'artifacts'))).toEqual([entry.id]);
    expect(await rebuildHistory(directory)).toEqual([entry]);
    expect(await readFile(join(directory, 'runs.previous.csv'), 'utf8')).toBe(unsupported);
    await rm(join(directory, 'runs.csv'));
    expect(await listHistory(directory)).toEqual([]);
    expect(await rebuildHistory(directory)).toEqual([entry]);
  });

  it('fails closed on invalid archive layouts and preserves prior catalog', async () => {
    await saveHistoryResult(directory, reportResult());
    const previous = await readFile(join(directory, 'runs.csv'));
    const unsupported = join(directory, 'artifacts', 'unknown');
    await mkdir(unsupported, { mode: 0o700 });
    await expect(rebuildHistory(directory)).rejects.toMatchObject({
      code: ERROR_CODES.SCHEMA_VERSION,
    });
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(previous);
    await rm(unsupported, { recursive: true });
    await writeFile(join(directory, 'artifacts', 'unexpected.txt'), 'leave me');
    await expect(rebuildHistory(directory)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(previous);
  });

  it('rejects invalid public options and absent IDs without creating unintended outputs', async () => {
    for (const options of [null, [], { timeline: '' }, { timeline: '\0' }, { timeline: 42 }])
      await expect(
        saveHistoryResult(directory, reportResult(), options as HistorySaveOptions),
      ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_ARGUMENT });
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(importHistoryArtifact(directory, '')).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
    });
    await prepareHistoryDirectory(directory);
    await expect(readHistoryResult(directory, '../escape')).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_ARGUMENT,
    });
    await expect(readHistoryResult(directory, 'unknown')).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });
    const entry = await saveHistoryResult(directory, reportResult());
    expect(await resolveHistoryArtifact(directory, entry.id)).toBe(
      await realpath(join(directory, entry.artifact)),
    );
    await expect(
      resolveHistoryArtifact(directory, entry.id, { timeline: true }),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
  });

  it('keeps grouped warmup and measured runs accessible after public series save and source removal', async () => {
    const source = join(temporary, 'original-series');
    const outcome = await repeatCommandWithDependencies(
      { program: 'synthetic', args: [] },
      { runs: 2, warmup: 1, outputDir: source, runOptions: { label: reportResult().commandLabel } },
      { run: async () => reportResult() },
    );
    const entries = await savePublicHistorySeries(directory, outcome.result, source);
    expect(entries.map(({ phase, attempt }) => [phase, attempt])).toEqual([
      ['warmup', 1],
      ['measured', 1],
      ['measured', 2],
    ]);
    expect(new Set(entries.map(({ seriesId }) => seriesId)).size).toBe(1);
    expect(await importHistoryArtifact(directory, join(source, 'series.json'))).toEqual(entries);
    await rm(source, { recursive: true });
    const measured = await listHistory(directory, { phase: 'measured' });
    expect(measured.map(({ id }) => id)).toEqual(entries.slice(1).map(({ id }) => id));
    for (const entry of entries)
      expect(await readHistoryResult(directory, entry.id)).toEqual(reportResult());
    expect((await rebuildHistory(directory)).map(({ id }) => id).sort()).toEqual(
      entries.map(({ id }) => id).sort(),
    );
    expect(await listHistory(directory)).toHaveLength(3);
  });
});

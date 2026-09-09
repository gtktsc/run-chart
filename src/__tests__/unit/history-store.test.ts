import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import {
  importHistoryArtifact,
  listHistory,
  prepareHistoryDirectory,
  readHistoryResult,
  rebuildHistory,
  saveHistoryResult,
} from '@services/history/store';
import { serializeResult } from '@services/serialization/serialize';

jest.mock(
  '@services/history/csv',
  () => jest.requireActual('@fixtures/history-csv').historyCsvTestModule,
);

describe('history archive and catalog', () => {
  let temporary: string;
  let directory: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'run-chart-history-store-'));
    directory = join(temporary, 'history');
  });
  afterEach(async () => {
    await rm(temporary, { recursive: true, force: true });
  });

  it('saves and reads exact public evidence; repeated import keeps one stable ID', async () => {
    const result = { ...reportResult(), commandLabel: 'build, "quoted"\r\n🙂' };
    const first = await saveHistoryResult(directory, result);
    const second = await saveHistoryResult(directory, result);
    expect(second.id).toBe(first.id);
    expect(await listHistory(directory)).toEqual([first]);
    expect(await readHistoryResult(directory, first.id)).toEqual(result);
    const catalog = await readFile(join(directory, 'runs.csv'), 'utf8');
    expect(catalog).toContain('commandLabel');
    expect(catalog).not.toContain('\r');
  });

  it('imports canonical copies while leaving the source untouched', async () => {
    const source = join(temporary, 'source.json');
    const raw = JSON.stringify({ ...reportResult(), env: { SECRET: 'must disappear' } });
    await writeFile(source, raw);
    const [entry] = await importHistoryArtifact(directory, source);
    expect(await readFile(source, 'utf8')).toBe(raw);
    expect(await readFile(join(directory, entry!.artifact), 'utf8')).toBe(
      serializeResult(reportResult()),
    );
    await rm(source);
    expect(await readHistoryResult(directory, entry!.id)).toEqual(reportResult());
  });

  it('recovers orphan captures and preserves invalid catalog bytes as a backup', async () => {
    const entry = await saveHistoryResult(directory, reportResult());
    const broken = Buffer.from([0xff, 0x0a]);
    await writeFile(join(directory, 'runs.csv'), broken);
    await expect(listHistory(directory)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await rebuildHistory(directory)).toEqual([entry]);
    expect(await readFile(join(directory, 'runs.previous.csv'))).toEqual(broken);
    expect(await listHistory(directory)).toEqual([entry]);
  });

  it('rejects edited capture bytes and symlink artifact paths', async () => {
    const entry = await saveHistoryResult(directory, reportResult());
    const artifact = join(directory, entry.artifact);
    await writeFile(artifact, serializeResult({ ...reportResult(), commandLabel: 'changed' }));
    await expect(readHistoryResult(directory, entry.id)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    await rm(artifact);
    await symlink(join(temporary, 'external.json'), artifact);
    await expect(readHistoryResult(directory, entry.id)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
  });

  it('preflights without adding a measurement and keeps concurrent distinct captures', async () => {
    await prepareHistoryDirectory(directory);
    expect(await listHistory(directory)).toEqual([]);
    const results = await Promise.all(
      ['first', 'second', 'third'].map((commandLabel) =>
        saveHistoryResult(directory, { ...reportResult(), commandLabel }),
      ),
    );
    expect((await listHistory(directory)).map((entry) => entry.id).sort()).toEqual(
      results.map((entry) => entry.id).sort(),
    );
  });
});

import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { reportResult } from '@fixtures/report-result';
import type { SeriesResult } from '@model/series';
import { artifactDigest } from '@services/history/archive';
import { prepareStoreDirectory } from '@services/history/filesystem';
import { archiveHistorySeries, readArchivedSeries } from '@services/history/series-archive';
import { serializeObservationResult } from '@services/serialization/observation';
import { parseResult } from '@services/serialization/parse';
import { serializeResult } from '@services/serialization/serialize';
import { repeatCommandWithDependencies } from '@services/series/run';
import { serializeSeries } from '@services/series/serialize';
import { seriesStatistics } from '@services/series/statistics';

describe('private history series archives', () => {
  let temporary: string;
  let source: string;
  let store: string;
  let series: SeriesResult;

  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'run-chart-history-series-'));
    source = join(temporary, 'source');
    store = await prepareStoreDirectory(join(temporary, 'history'));
    const outcome = await repeatCommandWithDependencies(
      { program: 'example', args: [] },
      { runs: 2, warmup: 1, outputDir: source, runOptions: { label: reportResult().commandLabel } },
      { run: async () => reportResult() },
    );
    series = outcome.result;
  });

  afterEach(async () => {
    await rm(temporary, { recursive: true, force: true });
  });

  it('preserves every attempt layout, publishes private canonical JSON, and rebuilds stable IDs', async () => {
    const runPath = join(source, 'run-0001.json');
    const result = parseResult(await readFile(runPath, 'utf8'));
    await writeFile(runPath, JSON.stringify({ ...result, args: ['private argument'] }));
    const entries = await archiveHistorySeries(store, series, source);
    const seriesId = `series-${artifactDigest(serializeSeries(series))}`;
    expect(entries.map(({ id }) => id)).toEqual([
      `${seriesId}-warmup-0001`,
      `${seriesId}-measured-0001`,
      `${seriesId}-measured-0002`,
    ]);
    expect(entries.map(({ phase, attempt }) => [phase, attempt])).toEqual([
      ['warmup', 1],
      ['measured', 1],
      ['measured', 2],
    ]);
    const archived = join(store, 'series', seriesId);
    expect(await readdir(archived)).toEqual([
      'run-0001.json',
      'run-0002.json',
      'series.json',
      'warmup-0001.json',
    ]);
    expect((await stat(archived)).mode & 0o777).toBe(0o700);
    expect((await stat(join(archived, 'series.json'))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(archived, 'series.json'), 'utf8')).toBe(serializeSeries(series));
    expect(await readFile(join(archived, 'run-0001.json'), 'utf8')).toBe(serializeResult(result));
    expect(await readArchivedSeries(store, seriesId)).toEqual(entries);
    expect(await archiveHistorySeries(store, series, source)).toEqual(entries);
    expect(await readdir(join(store, 'series'))).toEqual([seriesId]);
  });

  it('retains failed manifests while omitting their unsaved final attempt', async () => {
    const attempts = series.attempts.map((attempt, index) =>
      index === 2 ? { ...attempt, file: null } : attempt,
    );
    const failed: SeriesResult = {
      ...series,
      attempts,
      statistics: seriesStatistics(attempts),
      completion: {
        reason: 'artifact-error',
        exitCode: 1,
        error: { code: ERROR_CODES.IO, message: 'Cannot save attempt.' },
      },
    };
    const entries = await archiveHistorySeries(store, failed, source);
    expect(entries).toHaveLength(2);
    const seriesId = `series-${artifactDigest(serializeSeries(failed))}`;
    expect(await readdir(join(store, 'series', seriesId))).toEqual([
      'run-0001.json',
      'series.json',
      'warmup-0001.json',
    ]);
    expect(await readArchivedSeries(store, seriesId)).toEqual(entries);
  });

  it('reuses one complete archive when identical imports publish concurrently', async () => {
    const filesystem = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
    const rename = filesystem.rename;
    let arrivals = 0;
    let release: () => void = () => {};
    const bothReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    const race = jest.spyOn(filesystem, 'rename').mockImplementation(async (from, to) => {
      if (++arrivals === 2) release();
      await bothReady;
      await rename(from, to);
    });
    try {
      const [first, second] = await Promise.all([
        archiveHistorySeries(store, series, source),
        archiveHistorySeries(store, series, source),
      ]);
      expect(second).toEqual(first);
      expect(await readdir(join(store, 'series'))).toEqual([first[0]!.seriesId]);
    } finally {
      race.mockRestore();
    }
  });

  it('rejects non-owning observations referenced as series attempts', async () => {
    const { termination: _termination, ...sampled } = reportResult();
    const observation = serializeObservationResult({
      ...sampled,
      kind: 'observation',
      target: { pid: 123, processId: 'a'.repeat(64) },
      observation: { reason: 'duration-elapsed', requestedDurationMs: 1000 },
    });
    await writeFile(join(source, 'run-0001.json'), observation);
    await expect(archiveHistorySeries(store, series, source)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readdir(join(store, 'series'))).toEqual([]);
  });

  it('rejects missing source directories and regular-file source paths without creating archives', async () => {
    await expect(
      archiveHistorySeries(store, series, join(temporary, 'missing')),
    ).rejects.toMatchObject({ code: ERROR_CODES.IO });
    await expect(
      archiveHistorySeries(store, series, join(source, 'series.json')),
    ).rejects.toMatchObject({ code: ERROR_CODES.IO });
    expect(await readdir(store)).toEqual([]);
  });

  it.each(['whitespace', 'unknown-field'] as const)(
    'rejects archived attempt %s changes during rebuild',
    async (kind) => {
      const entries = await archiveHistorySeries(store, series, source);
      const entry = entries[1]!;
      const path = join(store, entry.artifact);
      const original = await readFile(path, 'utf8');
      await writeFile(
        path,
        kind === 'whitespace'
          ? `${original}\n`
          : JSON.stringify({ ...JSON.parse(original), command: 'ignored' }),
      );
      await expect(readArchivedSeries(store, entry.seriesId!)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_RESULT,
      });
    },
  );

  it.each(['label', 'cpu', 'termination'] as const)(
    'rejects a foreign %s capture before publication',
    async (kind) => {
      const result = reportResult();
      const changed: RunResult =
        kind === 'label'
          ? { ...result, commandLabel: 'foreign command' }
          : kind === 'cpu'
            ? {
                ...result,
                samples: result.samples.map((sample, index) =>
                  index === 1 ? { ...sample, observedCpuPercent: 238 } : sample,
                ),
                summary: { ...result.summary, averageCpuPercent: 159, maxCpuPercent: 238 },
              }
            : { ...result, termination: { ...result.termination, exitCode: 7 } };
      await writeFile(join(source, 'run-0001.json'), serializeResult(changed));
      await expect(archiveHistorySeries(store, series, source)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_RESULT,
      });
      expect(await readdir(join(store, 'series'))).toEqual([]);
    },
  );

  it('rejects symlink attempt files and traversal references', async () => {
    await unlink(join(source, 'run-0001.json'));
    await symlink(join(source, 'warmup-0001.json'), join(source, 'run-0001.json'));
    await expect(archiveHistorySeries(store, series, source)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    const invalid = {
      ...series,
      attempts: series.attempts.map((attempt, index) =>
        index === 1 ? { ...attempt, file: '../outside.json' } : attempt,
      ),
    };
    await expect(archiveHistorySeries(store, invalid, source)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readdir(join(store, 'series'))).toEqual([]);
  });

  it('rejects existing empty archives without replacing them', async () => {
    const seriesId = `series-${artifactDigest(serializeSeries(series))}`;
    const archived = join(store, 'series', seriesId);
    await mkdir(archived, { recursive: true, mode: 0o700 });
    await expect(archiveHistorySeries(store, series, source)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    expect(await readdir(archived)).toEqual([]);
    expect(await readdir(join(store, 'series'))).toEqual([seriesId]);
  });

  it('rejects changed full captures even when their manifest metrics still agree', async () => {
    const entries = await archiveHistorySeries(store, series, source);
    const sourceRun = reportResult();
    const changed = { ...sourceRun, startedAt: '2026-01-02T00:00:00.000Z' };
    await writeFile(join(source, 'run-0001.json'), serializeResult(changed));
    await expect(archiveHistorySeries(store, series, source)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readArchivedSeries(store, entries[0]!.seriesId!)).toEqual(entries);
  });

  it('keeps rebuild read-only and rejects invalid IDs, digest changes, and extra files', async () => {
    await expect(readArchivedSeries(store, '../outside')).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readdir(store)).toEqual([]);
    const entries = await archiveHistorySeries(store, series, source);
    const seriesId = entries[0]!.seriesId!;
    const archived = join(store, 'series', seriesId);
    await writeFile(join(archived, 'extra.json'), '{}');
    await expect(readArchivedSeries(store, seriesId)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    await unlink(join(archived, 'extra.json'));
    await writeFile(
      join(archived, 'series.json'),
      serializeSeries({ ...series, startedAt: '2026-01-02T00:00:00.000Z' }),
    );
    await expect(readArchivedSeries(store, seriesId)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });
});

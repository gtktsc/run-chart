import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult, Sample } from '@model';
import { reportResult } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';
import {
  importHistoryArtifact,
  listHistory,
  readHistoryResult,
  rebuildHistory,
  resolveHistoryArtifact,
  saveHistoryResult,
} from '@services/history/store';
import { createHistory } from '@services/sampling/history';
import { iterateTimelineSamples } from '@services/timeline/read';
import { prepareTimeline } from '@services/timeline/write';

jest.mock(
  '@services/history/csv',
  () => jest.requireActual('@fixtures/history-csv').historyCsvTestModule,
);

const filesystem = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
const realOpen = filesystem.open;

const writeCompleteTimeline = async (
  path: string,
  label = 'timeline capture',
  samples: readonly Sample[] = reportResult().samples,
): Promise<RunResult> => {
  const original = reportResult();
  const history = createHistory(2);
  samples.forEach(history.add);
  const collected = history.finish(original.durationMs);
  const result: RunResult = {
    ...original,
    commandLabel: label,
    measurement: {
      ...original.measurement,
      maxSamples: 2,
      cpuQuality: collected.cpuQuality,
      rssQuality: collected.rssQuality,
    },
    samples: collected.samples,
    summary: collected.summary,
    history: collected.history,
  };
  const writer = await prepareTimeline(path);
  samples.forEach((sample, index) => writer.add(sample, index + 1));
  await writer.finish(result);
  return result;
};

describe('history complete timeline retention', () => {
  let temporary: string;
  let directory: string;
  let source: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'run-chart-history-timelines-'));
    directory = join(temporary, 'history');
    source = join(temporary, 'source.ndjson');
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(temporary, { recursive: true, force: true });
  });

  it('retains every timeline sample after source removal and repeated catalog updates', async () => {
    const result = await writeCompleteTimeline(source);
    const original = await readFile(source);
    const [entry] = await importHistoryArtifact(directory, source);
    const [again] = await importHistoryArtifact(directory, source);
    expect(again).toEqual(entry);
    expect((await saveHistoryResult(directory, result)).timeline).toBe(entry!.timeline);
    await rm(source);
    const archived = await resolveHistoryArtifact(directory, entry!.id, { timeline: true });
    expect(archived).toBe(await realpath(join(directory, entry!.timeline!)));
    expect(await readFile(archived)).toEqual(original);
    const samples: Sample[] = [];
    for await (const sample of iterateTimelineSamples(archived)) samples.push(sample);
    expect(samples).toEqual(reportResult().samples);
    expect(await readHistoryResult(directory, entry!.id)).toEqual(result);
    expect(entry).toMatchObject({ samplesCollected: 5, samplesRetained: 2, samplesDropped: 3 });
    expect(await rebuildHistory(directory)).toEqual([entry]);
  });

  it('rejects mismatched complete timelines without publishing a catalog entry or temporary file', async () => {
    const result = await writeCompleteTimeline(source);
    await expect(
      saveHistoryResult(
        directory,
        { ...result, commandLabel: 'different result' },
        { timeline: source },
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    expect(await listHistory(directory)).toEqual([]);
    const [id] = await readdir(join(directory, 'artifacts'));
    expect(await readdir(join(directory, 'artifacts', id!))).toEqual(['result.json']);
  });

  it('rejects incomplete timeline imports before creating history', async () => {
    await writeCompleteTimeline(source);
    const incomplete = (await readFile(source, 'utf8')).split('\n').slice(0, -2).join('\n') + '\n';
    await writeFile(source, incomplete);
    await expect(importHistoryArtifact(directory, source)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(source, 'utf8')).toBe(incomplete);
  });

  it.each(['symlink', 'directory', 'missing'] as const)(
    'rejects %s timeline inputs and cleans staged output',
    async (kind) => {
      const result = await writeCompleteTimeline(source);
      const invalid = join(temporary, 'invalid-source');
      if (kind === 'symlink') await symlink(source, invalid);
      if (kind === 'directory') await mkdir(invalid);
      await expect(
        saveHistoryResult(directory, result, { timeline: invalid }),
      ).rejects.toMatchObject({ code: ERROR_CODES.IO });
      expect(await listHistory(directory)).toEqual([]);
      const [id] = await readdir(join(directory, 'artifacts'));
      expect(await readdir(join(directory, 'artifacts', id!))).toEqual(['result.json']);
    },
  );

  it('detects a source changed during copying and never publishes its timeline', async () => {
    const result = await writeCompleteTimeline(source);
    const original = await readFile(source);
    jest.spyOn(filesystem, 'open').mockImplementation(async (path, flags, mode) => {
      const file = await realOpen(path, flags, mode);
      if (String(path) === source) {
        const inspect = file.stat.bind(file);
        jest.spyOn(file, 'stat').mockImplementationOnce(async () => {
          const before = await inspect({ bigint: true });
          await writeFile(source, Buffer.concat([original, Buffer.from('changed')]));
          return before;
        });
      }
      return file;
    });
    await expect(saveHistoryResult(directory, result, { timeline: source })).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
      message: expect.stringContaining('changed'),
    });
    jest.restoreAllMocks();
    expect(await listHistory(directory)).toEqual([]);
    const [id] = await readdir(join(directory, 'artifacts'));
    expect(await readdir(join(directory, 'artifacts', id!))).toEqual(['result.json']);
  });

  it('does not overwrite an existing timeline that no longer matches its capture', async () => {
    const result = await writeCompleteTimeline(source);
    const entry = await saveHistoryResult(directory, result, { timeline: source });
    const other = join(temporary, 'other.ndjson');
    await writeCompleteTimeline(other, 'another capture');
    const corrupt = await readFile(other);
    const archived = join(directory, entry.timeline!);
    await writeFile(archived, corrupt);
    const catalog = await readFile(join(directory, 'runs.csv'));
    await expect(saveHistoryResult(directory, result, { timeline: source })).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readFile(archived)).toEqual(corrupt);
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(catalog);
    await expect(
      resolveHistoryArtifact(directory, entry.id, { timeline: true }),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    await expect(rebuildHistory(directory)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect((await readdir(join(directory, 'artifacts', entry.id))).sort()).toEqual([
      'result.json',
      'timeline.ndjson',
    ]);
  });

  it('rejects different evicted samples even when both complete timelines have the same footer', async () => {
    const samples = reportResult().samples.map((sample, index) => ({
      ...sample,
      schedulingDelayMs: [0, 1, 2, 5, 0][index]!,
    }));
    const changedSamples = samples.map((sample, index) => ({
      ...sample,
      schedulingDelayMs: [0, 2, 1, 5, 0][index]!,
    }));
    const result = await writeCompleteTimeline(source, 'timeline capture', samples);
    const other = join(temporary, 'different-samples.ndjson');
    expect(await writeCompleteTimeline(other, 'timeline capture', changedSamples)).toEqual(result);
    const entry = await saveHistoryResult(directory, result, { timeline: source });
    const archived = join(directory, entry.timeline!);
    const originalBytes = await readFile(archived);
    const originalCatalog = await readFile(join(directory, 'runs.csv'));
    expect(await readFile(other)).not.toEqual(originalBytes);

    await expect(importHistoryArtifact(directory, other)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    expect(await readFile(archived)).toEqual(originalBytes);
    expect(await readFile(join(directory, 'runs.csv'))).toEqual(originalCatalog);
    expect(await readHistoryResult(directory, entry.id)).toEqual(result);
  });

  it('rejects owned-run timelines for non-owning observations', async () => {
    const { termination: _termination, ...measurements } = reportResult();
    const observation: ObservationResult = {
      ...measurements,
      kind: 'observation',
      target: { pid: 123, processId: 'b'.repeat(64) },
      observation: { reason: 'requested-stop', requestedDurationMs: 5000 },
    };
    await expect(
      saveHistoryResult(directory, observation, { timeline: source }),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_ARGUMENT });
    expect(await listHistory(directory)).toEqual([]);
    const entry = await saveHistoryResult(directory, observation);
    expect(await readHistoryResult(directory, entry.id)).toEqual(observation);
    expect(await rebuildHistory(directory)).toEqual([entry]);
  });
});

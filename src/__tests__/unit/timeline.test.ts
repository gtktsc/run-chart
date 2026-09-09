import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import type { RunResult, Sample } from '@model';
import { reportResult } from '@fixtures/report-result';
import type { ProcessDetail } from '@model/sample';
import { createHistory } from '@services/sampling/history';
import { iterateTimelineSamples, validateTimeline } from '@services/timeline/read';
import { iterateTimelineCsv, renderTimelineReport } from '@services/timeline/render';
import { prepareTimeline } from '@services/timeline/write';

const resultWithSamples = (samples: readonly Sample[], maxSamples = 2): RunResult => {
  const history = createHistory(maxSamples);
  samples.forEach(history.add);
  const collected = history.finish(samples.at(-1)?.elapsedMs ?? 0);
  return {
    ...reportResult(),
    durationMs: samples.at(-1)?.elapsedMs ?? 0,
    measurement: {
      ...reportResult().measurement,
      maxSamples,
      cpuQuality: collected.cpuQuality,
      rssQuality: collected.rssQuality,
    },
    samples: collected.samples,
    summary: collected.summary,
    history: collected.history,
  };
};

const writeTimeline = async (path: string, samples = reportResult().samples) => {
  const result = resultWithSamples(samples);
  const writer = await prepareTimeline(path);
  samples.forEach((sample, index) => writer.add(sample, index + 1));
  await writer.finish(result);
  return result;
};

describe('complete timelines', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-timeline-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('preserves evicted peaks and exports every sample while retaining a bounded footer', async () => {
    const path = join(directory, 'run.ndjson');
    const result = await writeTimeline(path);
    expect(await validateTimeline(path)).toEqual(result);
    const samples: Sample[] = [];
    for await (const sample of iterateTimelineSamples(path)) samples.push(sample);
    expect(samples).toEqual(reportResult().samples);
    expect(result.history.dropped).toBe(3);
    const csv: string[] = [];
    for await (const row of iterateTimelineCsv(path)) csv.push(row);
    expect(csv.join('').split('\n')).toHaveLength(7);
    expect(csv.join('')).toContain('250,250,240');
    const report = await renderTimelineReport(path, { width: 80 });
    expect(report).toContain('Timeline: 5 samples; entire observation window');
    expect(report).toContain('240');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(['run.ndjson']);
  });

  it('rejects existing destinations, dangling symlinks, missing parents and invalid queue limits before recording', async () => {
    const path = join(directory, 'exists.ndjson');
    await writeFile(path, 'keep');
    await expect(prepareTimeline(path)).rejects.toMatchObject({ code: ERROR_CODES.FILE_EXISTS });
    expect(await readFile(path, 'utf8')).toBe('keep');
    const dangling = join(directory, 'symlink.ndjson');
    await symlink('missing-target', dangling);
    await expect(prepareTimeline(dangling)).rejects.toMatchObject({
      code: ERROR_CODES.FILE_EXISTS,
    });
    await expect(prepareTimeline(join(directory, 'missing', 'run.ndjson'))).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    await expect(
      prepareTimeline(join(directory, 'new.ndjson'), { maxQueuedBytes: 0 }),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_ARGUMENT });
  });

  it('keeps overflow as a partial artifact without throwing from sample delivery', async () => {
    const path = join(directory, 'overflow.ndjson');
    const writer = await prepareTimeline(path, { maxQueuedBytes: 64 });
    expect(() => writer.add(reportResult().samples[0]!, 1)).not.toThrow();
    expect(writer.error).toMatchObject({ code: ERROR_CODES.IO });
    await expect(writer.finish(resultWithSamples(reportResult().samples))).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
    expect(await readdir(directory)).toEqual(['overflow.ndjson.partial']);
    await expect(validateTimeline(writer.partialPath)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });

  it('never overwrites a destination created during collection and preserves the completed partial file', async () => {
    const path = join(directory, 'race.ndjson');
    const writer = await prepareTimeline(path);
    reportResult().samples.forEach((sample, index) => writer.add(sample, index + 1));
    await writeFile(path, 'other process');
    await expect(writer.finish(resultWithSamples(reportResult().samples))).rejects.toMatchObject({
      code: ERROR_CODES.FILE_EXISTS,
    });
    expect(await readFile(path, 'utf8')).toBe('other process');
    expect(await validateTimeline(writer.partialPath)).toEqual(
      resultWithSamples(reportResult().samples),
    );
  });

  it('rejects truncation, reordered samples and false whole-run summaries', async () => {
    const path = join(directory, 'valid.ndjson');
    await writeTimeline(path);
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    const cases = [lines.slice(0, -1), [lines[0], lines[2], lines[1], ...lines.slice(3)]];
    const footer = JSON.parse(lines.at(-1)!);
    footer.result.summary.maxCpuPercent = 300;
    cases.push([...lines.slice(0, -1), JSON.stringify(footer)]);
    for (const [index, records] of cases.entries()) {
      const broken = join(directory, `invalid-${index}.ndjson`);
      await writeFile(broken, `${records.join('\n')}\n`);
      await expect(validateTimeline(broken)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_RESULT,
      });
      const iterator = iterateTimelineSamples(broken);
      await expect(iterator.next()).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    }
  });

  it('removes an empty reservation when preparation aborts before workload start', async () => {
    const writer = await prepareTimeline(join(directory, 'empty.ndjson'));
    await writer.abort();
    expect(await readdir(directory)).toEqual([]);
  });

  it('refuses to publish a footer whose complete history disagrees with the sample stream', async () => {
    const writer = await prepareTimeline(join(directory, 'mismatch.ndjson'));
    reportResult().samples.forEach((sample, index) => writer.add(sample, index + 1));
    const result = resultWithSamples(reportResult().samples);
    await expect(
      writer.finish({
        ...result,
        summary: {
          ...result.summary,
          maxCpuPercent: 300,
          peaks: { ...result.summary.peaks!, cpu: { elapsedMs: 250, value: 300 } },
        },
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    expect(await readdir(directory)).toEqual(['mismatch.ndjson.partial']);
  });

  it('rejects malformed UTF-8, an oversized sample and a trailing record', async () => {
    const valid = join(directory, 'valid.ndjson');
    await writeTimeline(valid);
    const contents = await readFile(valid);
    const invalidUtf8 = join(directory, 'utf8.ndjson');
    await writeFile(
      invalidUtf8,
      Buffer.concat([contents.subarray(0, 10), Buffer.from([255]), contents.subarray(10)]),
    );
    await expect(validateTimeline(invalidUtf8)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
    const lines = contents.toString().trimEnd().split('\n');
    const oversized = join(directory, 'oversized.ndjson');
    const record = JSON.parse(lines[1]!);
    record.unknown = 'x'.repeat(1024 * 1024);
    await writeFile(
      oversized,
      `${[lines[0], JSON.stringify(record), ...lines.slice(2)].join('\n')}\n`,
    );
    await expect(validateTimeline(oversized)).rejects.toMatchObject({
      code: ERROR_CODES.FILE_TOO_LARGE,
    });
    await writeFile(valid, `${contents.toString()}{}\n`);
    await expect(validateTimeline(valid)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });

  it('preserves complete process ranks while accepting the footers independent detail retention limit', async () => {
    const rows: ProcessDetail[] = Array.from({ length: 100 }, (_, index) => ({
      processId: (index + 1).toString(16).padStart(64, '0'),
      parentProcessId: null,
      pid: index + 1,
      ppid: 0,
      observedCpuPercent: 1,
      observedRssBytes: 1024 ** 2,
      cpuQuality: 'complete',
      rssQuality: 'complete',
    }));
    const samples: Sample[] = Array.from({ length: 102 }, (_, index) => ({
      ...reportResult().samples[index === 0 ? 0 : 1]!,
      elapsedMs: index * 1000,
      intervalMs: index === 0 ? null : 1000,
      observedCpuPercent: index === 0 ? null : 100,
      observedRssBytes: 100 * 1024 ** 2,
      observedProcessCount: 100,
      processes: {
        cpu: index === 0 ? [] : rows,
        rss:
          index === 0
            ? rows.map((row) => ({
                ...row,
                observedCpuPercent: null,
                cpuQuality: 'unavailable' as const,
              }))
            : rows,
      },
    }));
    const result = resultWithSamples(samples, 200);
    expect(result.history.processDetailsDropped).toBe(2);
    expect(result.samples[0]!.processes).toBeUndefined();
    const path = join(directory, 'processes.ndjson');
    const writer = await prepareTimeline(path, { maxQueuedBytes: 16 * 1024 * 1024 });
    samples.forEach((sample, index) => writer.add(sample, index + 1));
    await writer.finish(result);
    expect(await validateTimeline(path)).toEqual(result);
    const iterator = iterateTimelineSamples(path);
    expect((await iterator.next()).value!.processes!.rss).toHaveLength(100);
    await iterator.return(undefined);
  });

  it('aborts cleanly while retaining a visibly incomplete artifact', async () => {
    const path = join(directory, 'aborted.ndjson');
    const writer = await prepareTimeline(path);
    writer.add(reportResult().samples[0]!, 1);
    await writer.abort();
    await writer.abort();
    expect(await readdir(directory)).toEqual(['aborted.ndjson.partial']);
    await expect(validateTimeline(writer.partialPath)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_RESULT,
    });
  });
});

describe('bounded timeline processing', () => {
  it('keeps bounded chart extrema and gaps across a synthetic day', async () => {
    const { createTimelineBins } = await import('@services/timeline/bins');
    const samples = reportResult().samples;
    const bins = createTimelineBins(86_400_000, 80);
    for (let index = 0; index <= 86_400; index++) {
      const missing = index % 500 === 0;
      bins.add({
        ...samples[1]!,
        elapsedMs: index * 1000,
        observedCpuPercent: missing ? null : index === 1 ? 900 : 10,
        observedRssBytes: index === 2 ? 1024 ** 3 : 1024 ** 2,
      });
    }
    expect(bins.points('cpu').length).toBeLessThanOrEqual(80 * 12);
    expect(bins.points('cpu')).toContainEqual([1, 900]);
    expect(bins.points('rss')).toContainEqual([2, 1024]);
    expect(bins.points('cpu').some((point) => point[1] === null)).toBe(true);
    expect(bins.compact('cpu')).toHaveLength(80);
    expect(bins.compact('cpu').every((value) => value === null)).toBe(true);
  });

  it('reads six synthetic hours without depending on retained-history capacity', async () => {
    const { open } = await import('node:fs/promises');
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-long-timeline-'));
    const path = join(directory, 'long.ndjson');
    const history = createHistory(2);
    const file = await open(path, 'wx');
    try {
      await file.writeFile(
        `${JSON.stringify({ type: 'header', format: 'run-chart-timeline', schemaVersion: 1 })}\n`,
      );
      let batch: string[] = [];
      for (let index = 0; index <= 21_600; index++) {
        const sample: Sample = {
          ...reportResult().samples[index === 0 ? 0 : 1]!,
          elapsedMs: index * 1000,
          intervalMs: index === 0 ? null : 1000,
          observedCpuPercent: index === 0 ? null : index === 1 ? 400 : 10,
        };
        history.add(sample);
        batch.push(JSON.stringify({ type: 'sample', sequence: index + 1, sample }));
        if (batch.length === 1000) {
          await file.writeFile(`${batch.join('\n')}\n`);
          batch = [];
        }
      }
      await file.writeFile(`${batch.join('\n')}\n`);
      const collected = history.finish(21_600_000);
      const result: RunResult = {
        ...reportResult(),
        durationMs: 21_600_000,
        measurement: {
          ...reportResult().measurement,
          maxSamples: 2,
          cpuQuality: collected.cpuQuality,
          rssQuality: collected.rssQuality,
        },
        samples: collected.samples,
        summary: collected.summary,
        history: collected.history,
      };
      await file.writeFile(`${JSON.stringify({ type: 'footer', result })}\n`);
      await file.close();
      expect(await validateTimeline(path)).toEqual(result);
      const report = await renderTimelineReport(path, { width: 80 });
      expect(report).toContain('21601 samples');
      expect(report).toContain('400');
    } finally {
      await file.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

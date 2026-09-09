import { mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { safeTerminalText } from '@helpers/terminal-text';
import { readResultFile, writeResultFile } from '@services/serialization/files';
import { parseResult } from '@services/serialization/parse';
import { serializeResult } from '@services/serialization/serialize';

describe('versioned JSON', () => {
  it('round trips the public shape without changing input', () => {
    const result = reportResult();
    const original = JSON.stringify(result);
    expect(parseResult(serializeResult(result))).toEqual(result);
    expect(JSON.stringify(result)).toBe(original);
  });

  it('drops unknown execution data at every serialization boundary', () => {
    const result = {
      ...reportResult(),
      env: { SECRET: 'secret-value' },
      cwd: '/private/work',
      args: ['--token'],
      toJSON: () => 'called',
    };
    const text = serializeResult(result);
    expect(text).not.toMatch(/secret-value|private\/work|--token|called|toJSON/);
    expect(
      parseResult(JSON.stringify({ ...reportResult(), args: ['secret-value'] })),
    ).not.toHaveProperty('args');
  });

  it.each([
    null,
    [],
    {},
    { schemaVersion: 1 },
    { ...reportResult(), durationMs: -1 },
    { ...reportResult(), durationMs: Infinity },
  ])('rejects malformed result %p', (result) => {
    expect(() => parseResult(JSON.stringify(result))).toThrow();
  });

  it('rejects unknown schema versions with a stable code', () => {
    expect(() => parseResult(JSON.stringify({ ...reportResult(), schemaVersion: 2 }))).toThrow(
      expect.objectContaining({ code: ERROR_CODES.SCHEMA_VERSION }),
    );
  });

  it('rejects bad chronology, counts, qualities and summary', () => {
    const result = reportResult();
    for (const change of [
      { samples: [...result.samples].reverse() },
      { history: { ...result.history, collected: 6 } },
      { history: { ...result.history, fromElapsedMs: 3 } },
      { summary: { ...result.summary, maxCpuPercent: 20 } },
      { summary: { ...result.summary, cpuCoveredMs: 1500 } },
      { summary: { ...result.summary, cpuCoverageRatio: 0.7 } },
      { summary: { ...result.summary, averageCpuPercent: 180 } },
      { measurement: { ...result.measurement, rssQuality: 'complete' } },
      { samples: result.samples.map((sample) => ({ ...sample, cpuQuality: 'complete' })) },
    ])
      expect(() => parseResult(JSON.stringify({ ...result, ...change }))).toThrow();
  });

  it('preserves the full-run summary after history truncation', () => {
    const result = reportResult();
    const truncated = {
      ...result,
      measurement: { ...result.measurement, maxSamples: 2 },
      samples: result.samples.slice(-2),
      history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
    };
    expect(parseResult(serializeResult(truncated)).summary).toEqual(result.summary);
  });

  it('rejects excessive samples and unsafe integer byte counts', () => {
    const result = reportResult();
    expect(() =>
      serializeResult({ ...result, measurement: { ...result.measurement, maxSamples: 2 } }),
    ).toThrow();
    expect(() =>
      serializeResult({
        ...result,
        samples: result.samples.map((sample) => ({
          ...sample,
          observedRssBytes: Number.MAX_SAFE_INTEGER + 1,
        })),
      }),
    ).toThrow();
  });

  it('rejects JSON over 64 MiB before parsing', () => {
    expect(() => parseResult(' '.repeat(MAX_JSON_BYTES + 1))).toThrow(
      expect.objectContaining({ code: ERROR_CODES.FILE_TOO_LARGE }),
    );
  });
});

describe('terminal text', () => {
  it('removes CSI, OSC, DCS, C1, newlines and bidi controls', () => {
    const input =
      '\x1b[31mred\x1b[0m\x1b]8;;https://bad\x07link\x1b]8;;\x07\x1bPsecret\x1b\\\n\x85\u202efine';
    expect(safeTerminalText(input)).toBe('redlinkfine');
    expect(safeTerminalText('\x9b2Jok\x9dtitle\x9c')).toBe('ok');
  });

  it('bounds text without splitting surrogate pairs', () => {
    expect(safeTerminalText('😀'.repeat(500), 8)).toHaveLength(8);
    expect(safeTerminalText('text', 0)).toBe('');
    expect(safeTerminalText('abc\x1b]unfinished')).toBe('abc');
  });
});

describe('result files', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-json-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('publishes a private valid file and cleans temporary files', async () => {
    const path = join(directory, 'run.json');
    await writeResultFile(path, reportResult());
    expect(await readResultFile(path)).toEqual(reportResult());
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(['run.json']);
  });

  it('never overwrites an existing destination and cleans after failure', async () => {
    const path = join(directory, 'run.json');
    await writeFile(path, 'existing');
    await expect(writeResultFile(path, reportResult())).rejects.toMatchObject({
      code: ERROR_CODES.FILE_EXISTS,
    });
    expect(await readFile(path, 'utf8')).toBe('existing');
    expect(await readdir(directory)).toEqual(['run.json']);
  });

  it('allows exactly one writer to publish concurrently', async () => {
    const path = join(directory, 'run.json');
    const writes = await Promise.allSettled([
      writeResultFile(path, reportResult()),
      writeResultFile(path, reportResult()),
    ]);
    expect(writes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await readResultFile(path)).toEqual(reportResult());
    expect(await readdir(directory)).toEqual(['run.json']);
  });

  it('rejects oversized files before loading their contents', async () => {
    const path = join(directory, 'large.json');
    await writeFile(path, '');
    await truncate(path, MAX_JSON_BYTES + 1);
    await expect(readResultFile(path)).rejects.toMatchObject({ code: ERROR_CODES.FILE_TOO_LARGE });
  });
});

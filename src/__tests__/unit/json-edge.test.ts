import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { readResultFile, writeResultFile } from '@services/serialization/files';
import { parseResult } from '@services/serialization/parse';
import { serializeResult } from '@services/serialization/serialize';

describe('result validation edge cases', () => {
  it('rejects sparse sample and diagnostic arrays with a stable error', () => {
    const result = reportResult();
    const sparse = [...result.samples];
    Reflect.deleteProperty(sparse, '1');
    expect(() => serializeResult({ ...result, samples: sparse })).toThrow(
      expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }),
    );
    expect(() =>
      serializeResult({ ...result, measurement: { ...result.measurement, diagnostics: Array(1) } }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }));
  });
  it('rejects impossible snapshot duration, delay, interval and process observations', () => {
    const result = reportResult();
    for (const change of [
      { collectionDurationMs: result.durationMs + 1 },
      { schedulingDelayMs: result.durationMs + 1 },
      { intervalMs: 249 },
      { observedProcessCount: 0 },
    ]) {
      expect(() =>
        serializeResult({
          ...result,
          samples: result.samples.map((sample, index) =>
            index === 1 ? { ...sample, ...change } : sample,
          ),
        }),
      ).toThrow(expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }));
    }
  });

  it('checks integer maxima exactly without a relative floating-point tolerance', () => {
    const result = reportResult();
    const samples = result.samples.map((sample) => ({
      ...sample,
      observedRssBytes: sample.observedRssBytes === null ? null : Number.MAX_SAFE_INTEGER,
    }));
    const wrong = {
      ...result,
      samples,
      summary: { ...result.summary, maxObservedRssBytes: Number.MAX_SAFE_INTEGER - 1 },
    };
    expect(() => serializeResult(wrong)).toThrow(
      expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }),
    );
  });

  it('rejects bigint and nonfinite summary values before JSON conversion', () => {
    const result = reportResult();
    for (const value of [1n, NaN, Infinity, -Infinity]) {
      const input = { ...result, summary: { ...result.summary, maxObservedRssBytes: value } };
      expect(() => serializeResult(input as unknown as ReturnType<typeof reportResult>)).toThrow(
        expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }),
      );
    }
  });

  it('drops nested unknown values and serialization hooks without evaluating them', () => {
    const result = reportResult();
    const hook = jest.fn(() => {
      throw new Error('must not run');
    });
    const hostile = {
      ...result,
      termination: { ...result.termination, env: 'secret', toJSON: hook },
      measurement: { ...result.measurement, hostname: 'secret', toJSON: hook },
      summary: { ...result.summary, logs: 'secret', toJSON: hook },
      history: { ...result.history, cwd: 'secret', toJSON: hook },
      samples: result.samples.map((sample) => ({ ...sample, args: ['secret'], toJSON: hook })),
    };
    expect(parseResult(serializeResult(hostile))).toEqual(result);
    expect(hook).not.toHaveBeenCalled();
  });
});

describe('file edge cases', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-file-edge-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('accepts an exactly 64 MiB JSON file', async () => {
    const path = join(directory, 'boundary.json');
    const json = serializeResult(reportResult());
    await writeFile(path, `${json}${' '.repeat(MAX_JSON_BYTES - Buffer.byteLength(json))}`);
    expect(await readResultFile(path)).toEqual(reportResult());
  });

  it('rejects directories as inputs with a stable error', async () => {
    await expect(readResultFile(directory)).rejects.toMatchObject({ code: ERROR_CODES.IO });
  });

  it('rejects invalid UTF-8 instead of silently rewriting the public label', async () => {
    const path = join(directory, 'invalid-utf8.json');
    const json = serializeResult(reportResult());
    const offset = json.indexOf('example build');
    await writeFile(
      path,
      Buffer.concat([
        Buffer.from(json.slice(0, offset)),
        Buffer.from([0xff]),
        Buffer.from(json.slice(offset)),
      ]),
    );
    await expect(readResultFile(path)).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
  });

  it('does not create temporary files for invalid results', async () => {
    await expect(
      writeResultFile(join(directory, 'result.json'), { ...reportResult(), durationMs: -1 }),
    ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_RESULT });
    expect(await readdir(directory)).toEqual([]);
  });

  it('does not overwrite a symlink or its target', async () => {
    const target = join(directory, 'original.json');
    const destination = join(directory, 'result.json');
    await writeFile(target, 'original');
    await symlink(target, destination);
    await expect(writeResultFile(destination, reportResult())).rejects.toMatchObject({
      code: ERROR_CODES.FILE_EXISTS,
    });
    expect(await readFile(target, 'utf8')).toBe('original');
    expect((await readdir(directory)).sort()).toEqual(['original.json', 'result.json']);
  });
});

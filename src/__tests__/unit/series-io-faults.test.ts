import { mkdtemp, open, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { parseResult } from '@services/serialization/parse';
import { repeatCommandWithDependencies } from '@services/series/run';
import { parseSeries, serializeSeries } from '@services/series/serialize';

jest.mock('node:fs/promises', () => ({
  ...jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises'),
  open: jest.fn(),
  unlink: jest.fn(),
}));

const actual = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
const diskFull = () => Object.assign(new Error('disk full'), { code: 'ENOSPC' });

describe('series artifact failures', () => {
  let directory: string;
  let outputDir: string;
  const command = { program: 'example', args: [] };
  beforeEach(async () => {
    jest.mocked(open).mockImplementation(actual.open);
    jest.mocked(unlink).mockImplementation(actual.unlink);
    directory = await mkdtemp(join(tmpdir(), 'run-chart-series-fault-'));
    outputDir = join(directory, 'results');
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const failWrite = (filename: string, method: 'writeFile' | 'sync' = 'writeFile') => {
    jest.mocked(open).mockImplementation(async (...args) => {
      const file = await actual.open(...args);
      if (basename(String(args[0])).startsWith(`.${filename}.`))
        jest.spyOn(file, method).mockRejectedValue(diskFull());
      return file;
    });
  };

  it.each(['writeFile', 'sync'] as const)(
    'stops on an attempt %s failure with earlier artifacts intact',
    async (method) => {
      failWrite('run-0002.json', method);
      const run = jest.fn(async () => reportResult());
      const outcome = await repeatCommandWithDependencies(command, { runs: 3, outputDir }, { run });
      expect(run).toHaveBeenCalledTimes(2);
      expect(outcome).toMatchObject({
        cliExitCode: 1,
        manifestSaved: true,
        result: {
          completion: { reason: 'artifact-error', error: { code: ERROR_CODES.IO } },
          attempts: [{ file: 'run-0001.json' }, { file: null }],
        },
      });
      expect(await readdir(outputDir)).toEqual(['run-0001.json', 'series.json']);
      expect(parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).durationMs).toBe(
        1000,
      );
      expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toEqual(
        outcome.result,
      );
    },
  );

  it('retains a timed-out workload status when its result cannot be written', async () => {
    failWrite('run-0001.json');
    const result = reportResult();
    const run = jest.fn(async () => ({
      ...result,
      termination: {
        ...result.termination,
        interrupted: true,
        timedOut: true,
        requestedSignal: 'SIGTERM' as const,
      },
    }));
    const outcome = await repeatCommandWithDependencies(command, { runs: 2, outputDir }, { run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 124,
      manifestSaved: true,
      result: {
        completion: { reason: 'artifact-error', exitCode: 124 },
        attempts: [{ file: null, termination: { timedOut: true } }],
      },
    });
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toEqual(
      outcome.result,
    );
  });

  it('returns the complete in-memory evidence when writing the manifest fails', async () => {
    failWrite('series.json');
    const run = jest.fn(async () => reportResult());
    const outcome = await repeatCommandWithDependencies(command, { runs: 2, outputDir }, { run });
    expect(run).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: false,
      result: {
        completion: { reason: 'artifact-error', error: { code: ERROR_CODES.IO } },
        attempts: [{ file: 'run-0001.json' }, { file: 'run-0002.json' }],
      },
    });
    expect(await readdir(outputDir)).toEqual(['run-0001.json', 'run-0002.json']);
    expect(parseSeries(serializeSeries(outcome.result))).toEqual(outcome.result);
    for (const name of ['run-0001.json', 'run-0002.json'])
      expect(parseResult(await readFile(join(outputDir, name), 'utf8')).durationMs).toBe(1000);
  });

  it('prepares the manifest before launching the first workload', async () => {
    jest.mocked(open).mockRejectedValue(diskFull());
    const run = jest.fn(async () => reportResult());
    const outcome = await repeatCommandWithDependencies(command, { runs: 2, outputDir }, { run });
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: false,
      result: {
        attempts: [],
        completion: { reason: 'artifact-error', error: { code: ERROR_CODES.IO } },
      },
    });
    expect(await readdir(outputDir)).toEqual([]);
    expect(parseSeries(serializeSeries(outcome.result))).toEqual(outcome.result);
  });

  it('checks cancellation after result publication before launching another attempt', async () => {
    const controller = new AbortController();
    jest.mocked(open).mockImplementation(async (...args) => {
      const file = await actual.open(...args);
      if (basename(String(args[0])).startsWith('.run-0001.json.')) {
        const write = file.writeFile.bind(file);
        jest.spyOn(file, 'writeFile').mockImplementation(async (...parameters) => {
          await write(...parameters);
          controller.abort('SIGINT');
        });
      }
      return file;
    });
    const run = jest.fn(async () => reportResult());
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 3, outputDir, runOptions: { signal: controller.signal } },
      { run },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      cliExitCode: 130,
      manifestSaved: true,
      result: {
        completion: { reason: 'interrupted' },
        attempts: [{ file: 'run-0001.json' }],
      },
    });
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toEqual(
      outcome.result,
    );
  });

  it('reports temporary-file cleanup failure after a manifest was successfully published', async () => {
    jest.mocked(unlink).mockImplementation(async (path) => {
      if (basename(String(path)).startsWith('.series.json.'))
        throw Object.assign(new Error('cleanup denied'), { code: 'EACCES' });
      await actual.unlink(path);
    });
    const outcome = await repeatCommandWithDependencies(
      command,
      { runs: 1, outputDir },
      {
        run: async () => reportResult(),
      },
    );
    expect(outcome).toMatchObject({
      cliExitCode: 1,
      manifestSaved: true,
      result: { completion: { reason: 'artifact-error', error: { code: ERROR_CODES.IO } } },
    });
    const published = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
    expect(published.completion).toEqual({ reason: 'completed', exitCode: 0 });
    expect(published.attempts).toEqual(outcome.result.attempts);
    expect(parseSeries(serializeSeries(outcome.result))).toEqual(outcome.result);
    expect(parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).durationMs).toBe(
      1000,
    );
  });
});

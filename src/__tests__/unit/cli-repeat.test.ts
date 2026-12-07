import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { createLiveDisplay } from '@cli/live';
import { writeDiagnostic, writeText } from '@cli/output';
import { executeRepeat } from '@cli/repeat';
import type { ParsedCli } from '@cli/types';
import { reportResult } from '@fixtures/report-result';
import { runCommandWithDependencies } from '@services/command/run';
import { RunChartError } from '@services/errors';
import { parseResult } from '@services/serialization/parse';
import { parseSeries } from '@services/series/serialize';

jest.mock('@services/command/run', () => ({ runCommandWithDependencies: jest.fn() }));
jest.mock('@cli/live', () => ({ createLiveDisplay: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(),
  writeText: jest.fn(),
}));

describe('repeat command lifecycle', () => {
  let directory: string;
  let outputDir: string;
  let intListeners: ReturnType<NodeJS.Process['listeners']>;
  let termListeners: ReturnType<NodeJS.Process['listeners']>;
  let tty: PropertyDescriptor | undefined;
  const live = { update: jest.fn(), stop: jest.fn() };
  const options = (): Extract<ParsedCli, { mode: 'repeat' }> => ({
    mode: 'repeat',
    command: { program: 'example', args: [] },
    repeatOptions: { runs: 2, outputDir, runOptions: { intervalMs: 250 } },
    reportOptions: { summary: true },
    noColor: true,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    directory = await mkdtemp(join(tmpdir(), 'run-chart-cli-repeat-'));
    outputDir = join(directory, 'results');
    intListeners = process.listeners('SIGINT');
    termListeners = process.listeners('SIGTERM');
    tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: false, configurable: true });
    jest.mocked(createLiveDisplay).mockReturnValue(live);
    jest.mocked(runCommandWithDependencies).mockResolvedValue(reportResult());
  });

  afterEach(async () => {
    expect(process.listeners('SIGINT')).toEqual(intListeners);
    expect(process.listeners('SIGTERM')).toEqual(termListeners);
    if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
    else Reflect.deleteProperty(process.stderr, 'isTTY');
    await rm(directory, { recursive: true, force: true });
  });

  it('saves independent attempts and their manifest before reporting success', async () => {
    expect(await executeRepeat(options())).toBe(0);
    expect(await readdir(outputDir)).toEqual(['run-0001.json', 'run-0002.json', 'series.json']);
    const manifest = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
    expect(manifest).toMatchObject({
      completion: { reason: 'completed', exitCode: 0 },
      attempts: [{ file: 'run-0001.json' }, { file: 'run-0002.json' }],
    });
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('2 measured / 2 requested'),
    );
    expect(live.stop).toHaveBeenCalledTimes(2);
    expect(writeDiagnostic).not.toHaveBeenCalled();
  });

  it.each([0, 7])(
    'preserves workload status %s when manifest publication fails',
    async (exitCode) => {
      jest.mocked(runCommandWithDependencies).mockImplementation(async () => {
        await writeFile(join(outputDir, 'series.json'), 'concurrent manifest');
        const result = reportResult();
        return { ...result, termination: { ...result.termination, exitCode } };
      });
      expect(await executeRepeat(options())).toBe(exitCode || 1);
      expect(await readFile(join(outputDir, 'series.json'), 'utf8')).toBe('concurrent manifest');
      expect(
        parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).termination.exitCode,
      ).toBe(exitCode);
      expect((await readdir(outputDir)).some((name) => name.endsWith('.tmp'))).toBe(false);
      expect(writeDiagnostic).toHaveBeenCalledWith(
        expect.objectContaining({
          code: ERROR_CODES.IO,
          message: expect.stringContaining('Series manifest was not saved'),
        }),
      );
      expect(writeText).toHaveBeenCalledWith(
        process.stderr,
        expect.stringContaining('artifact-error'),
      );
    },
  );

  it.each([0, 7])(
    'retains saved artifacts and status %s when report output fails',
    async (exitCode) => {
      const result = reportResult();
      jest.mocked(runCommandWithDependencies).mockResolvedValue({
        ...result,
        termination: { ...result.termination, exitCode },
      });
      const failure = new Error('report stream closed');
      jest.mocked(writeText).mockRejectedValue(failure);
      expect(await executeRepeat(options())).toBe(exitCode || 1);
      const manifest = parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'));
      expect(manifest.completion.exitCode).toBe(exitCode);
      expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    },
  );

  it('reports invalid series arguments and restores signal listeners before any workload', async () => {
    const parsed = options();
    expect(
      await executeRepeat({ ...parsed, repeatOptions: { ...parsed.repeatOptions, runs: 0 } }),
    ).toBe(2);
    expect(runCommandWithDependencies).not.toHaveBeenCalled();
    expect(writeDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({ code: ERROR_CODES.INVALID_ARGUMENT }),
    );
    expect(await readdir(directory)).toEqual([]);
  });

  it('stops live display and saves failure evidence when a workload cannot start', async () => {
    jest
      .mocked(runCommandWithDependencies)
      .mockRejectedValue(new RunChartError(ERROR_CODES.NOT_FOUND, 'Command not found.'));
    expect(await executeRepeat(options())).toBe(127);
    expect(live.stop).toHaveBeenCalledTimes(1);
    expect(await readdir(outputDir)).toEqual(['series.json']);
    expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toMatchObject({
      attempts: [],
      completion: { reason: 'run-error', exitCode: 127 },
    });
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)(
    'aborts active attempt on %s, forwards later signals, and starts no further attempt',
    async (signal, status) => {
      const forwarded = jest.fn();
      jest
        .mocked(runCommandWithDependencies)
        .mockImplementation(async (_command, config, dependencies) => {
          const unsubscribe = dependencies!.subscribeInterrupt!(forwarded);
          process.emit(signal);
          expect(config!.signal!.aborted).toBe(true);
          expect(config!.signal!.reason).toBe(signal);
          expect(forwarded).not.toHaveBeenCalled();
          process.emit('SIGTERM');
          expect(forwarded).toHaveBeenCalledWith('SIGTERM');
          unsubscribe();
          process.emit('SIGINT');
          expect(forwarded).toHaveBeenCalledTimes(1);
          return reportResult();
        });
      expect(await executeRepeat(options())).toBe(status);
      expect(runCommandWithDependencies).toHaveBeenCalledTimes(1);
      expect(await readdir(outputDir)).toEqual(['run-0001.json', 'series.json']);
      expect(parseSeries(await readFile(join(outputDir, 'series.json'), 'utf8'))).toMatchObject({
        completion: { reason: 'interrupted', exitCode: status },
      });
    },
  );

  it.each([false, true])('streams live samples only when stderr is a TTY (%s)', async (isTTY) => {
    Object.defineProperty(process.stderr, 'isTTY', { value: isTTY, configurable: true });
    jest
      .mocked(runCommandWithDependencies)
      .mockImplementation(async (_command, _options, dependencies) => {
        dependencies!.onSample?.(reportResult().samples[0]!, 1);
        return reportResult();
      });
    expect(await executeRepeat({ ...options(), live: true })).toBe(0);
    expect(live.update).toHaveBeenCalledTimes(isTTY ? 2 : 0);
    expect(live.stop).toHaveBeenCalledTimes(2);
  });
});

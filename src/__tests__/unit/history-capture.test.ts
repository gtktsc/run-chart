import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { executeAttach } from '@cli/attach';
import { writeDiagnostic, writeText } from '@cli/output';
import { executeRepeat } from '@cli/repeat';
import { executeRun } from '@cli/run';
import type { ParsedCli } from '@cli/types';
import { reportResult } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';
import { runCommandWithDependencies } from '@services/command/run';
import { RunChartError } from '@services/errors';
import {
  prepareHistoryDirectory,
  saveHistoryResult,
  saveHistorySeries,
} from '@services/history/store';
import { observeProcessWithDependencies } from '@services/observation/process';
import { parseResult } from '@services/serialization/parse';
import { prepareTimeline } from '@services/timeline/write';

jest.mock('@services/command/run', () => ({ runCommandWithDependencies: jest.fn() }));
jest.mock('@services/observation/process', () => ({ observeProcessWithDependencies: jest.fn() }));
jest.mock('@services/history/store', () => ({
  prepareHistoryDirectory: jest.fn(),
  saveHistoryResult: jest.fn(),
  saveHistorySeries: jest.fn(),
}));
jest.mock('@services/timeline/write', () => ({ prepareTimeline: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(),
  writeText: jest.fn(),
}));

const runOptions = (): Extract<ParsedCli, { mode: 'run' }> => ({
  mode: 'run',
  command: { program: 'example', args: [] },
  runOptions: {},
  reportOptions: { summary: true },
  noColor: true,
});
const observation = (): ObservationResult => {
  const { termination: _termination, ...result } = reportResult();
  return {
    ...result,
    kind: 'observation',
    target: { pid: 42, processId: 'a'.repeat(64) },
    observation: { reason: 'duration-elapsed', requestedDurationMs: 1000 },
  };
};
const attachOptions = (): Extract<ParsedCli, { mode: 'attach' }> => ({
  mode: 'attach',
  target: { pid: 42, durationMs: 1000 },
  observationOptions: {},
  reportOptions: { summary: true },
  noColor: true,
});

describe('opt-in capture history', () => {
  let directory: string;
  let historyDir: string;
  let signals: [ReturnType<NodeJS.Process['listeners']>, ReturnType<NodeJS.Process['listeners']>];
  const timeline = {
    add: jest.fn(),
    finish: jest.fn(),
    abort: jest.fn(),
    error: undefined,
    partialPath: 'timeline.ndjson.partial',
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    directory = await mkdtemp(join(tmpdir(), 'run-chart-history-cli-'));
    historyDir = join(directory, 'history');
    signals = [process.listeners('SIGINT'), process.listeners('SIGTERM')];
    jest.mocked(runCommandWithDependencies).mockResolvedValue(reportResult());
    jest.mocked(observeProcessWithDependencies).mockReturnValue({
      result: Promise.resolve(observation()),
      samples: {
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ value: undefined, done: true as const }),
        }),
      },
    });
    jest.mocked(prepareTimeline).mockResolvedValue(timeline);
  });
  afterEach(async () => {
    expect(process.listeners('SIGINT')).toEqual(signals[0]);
    expect(process.listeners('SIGTERM')).toEqual(signals[1]);
    await rm(directory, { recursive: true, force: true });
  });

  it('does not touch history without an explicit option', async () => {
    expect(await executeRun(runOptions())).toBe(0);
    expect(await executeAttach(attachOptions())).toBe(0);
    expect(
      await executeRepeat({
        mode: 'repeat',
        command: { program: 'example', args: [] },
        repeatOptions: { runs: 1, outputDir: join(directory, 'no-history-series') },
        reportOptions: {},
        noColor: true,
      }),
    ).toBe(0);
    expect(prepareHistoryDirectory).not.toHaveBeenCalled();
    expect(saveHistoryResult).not.toHaveBeenCalled();
    expect(saveHistorySeries).not.toHaveBeenCalled();
  });

  it('stores a completed run without requiring --output', async () => {
    expect(await executeRun({ ...runOptions(), historyDir })).toBe(0);
    expect(saveHistoryResult).toHaveBeenCalledWith(historyDir, reportResult());
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('example build'),
    );
  });

  it.each([0, 7])(
    'keeps workload status %s and explicit JSON when history publication fails',
    async (exitCode) => {
      const result = reportResult();
      Object.assign(result.termination, { exitCode });
      jest.mocked(runCommandWithDependencies).mockResolvedValue(result);
      const failure = new Error('history unavailable');
      jest.mocked(saveHistoryResult).mockRejectedValue(failure);
      const output = join(directory, 'result.json');
      expect(await executeRun({ ...runOptions(), historyDir, output })).toBe(exitCode || 1);
      expect(parseResult(await readFile(output, 'utf8')).termination.exitCode).toBe(exitCode);
      expect(writeDiagnostic).toHaveBeenCalledWith(failure);
      expect(writeText).toHaveBeenCalled();
    },
  );

  it('preflights every requested output before starting a workload', async () => {
    const failure = new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Output overlaps history.');
    jest.mocked(prepareHistoryDirectory).mockRejectedValue(failure);
    expect(
      await executeRun({
        ...runOptions(),
        historyDir,
        output: 'result.json',
        childStdout: 'stdout.log',
        childStderr: 'stderr.log',
        timeline: 'full.ndjson',
      }),
    ).toBe(2);
    expect(prepareHistoryDirectory).toHaveBeenCalledWith(historyDir, [
      'result.json',
      'stdout.log',
      'stderr.log',
      'full.ndjson',
      'full.ndjson.partial',
    ]);
    expect(runCommandWithDependencies).not.toHaveBeenCalled();
    expect(saveHistoryResult).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'archives timeline only after successful finish (failure=%s)',
    async (failed) => {
      if (failed) timeline.finish.mockRejectedValue(new Error('timeline failed'));
      const path = join(directory, 'full.ndjson');
      expect(await executeRun({ ...runOptions(), historyDir, timeline: path })).toBe(
        failed ? 1 : 0,
      );
      if (failed) expect(saveHistoryResult).toHaveBeenCalledWith(historyDir, reportResult());
      else
        expect(saveHistoryResult).toHaveBeenCalledWith(historyDir, reportResult(), {
          timeline: path,
        });
    },
  );

  it('archives an observation without a fabricated termination', async () => {
    const kill = jest.spyOn(process, 'kill');
    try {
      expect(await executeAttach({ ...attachOptions(), historyDir })).toBe(0);
      expect(saveHistoryResult).toHaveBeenCalledWith(historyDir, observation());
      expect(jest.mocked(saveHistoryResult).mock.calls[0]![1]).not.toHaveProperty('termination');
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it('stops before observing when history preparation fails', async () => {
    jest.mocked(prepareHistoryDirectory).mockRejectedValue(new Error('store unavailable'));
    expect(await executeAttach({ ...attachOptions(), historyDir })).toBe(1);
    expect(observeProcessWithDependencies).not.toHaveBeenCalled();
  });

  it('keeps observation report when history save fails', async () => {
    jest.mocked(saveHistoryResult).mockRejectedValue(new Error('store full'));
    expect(await executeAttach({ ...attachOptions(), historyDir })).toBe(1);
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('duration-elapsed'),
    );
  });

  it.each([0, 7])(
    'archives completed series attempts from in-memory outcome when manifest publication fails, status %s',
    async (exitCode) => {
      const outputDir = join(directory, 'series');
      jest.mocked(runCommandWithDependencies).mockImplementation(async () => {
        await writeFile(join(outputDir, 'series.json'), 'concurrent writer');
        const result = reportResult();
        return { ...result, termination: { ...result.termination, exitCode } };
      });
      expect(
        await executeRepeat({
          mode: 'repeat',
          command: { program: 'example', args: [] },
          historyDir,
          repeatOptions: { runs: 1, outputDir },
          reportOptions: { summary: true },
          noColor: true,
        }),
      ).toBe(exitCode || 1);
      expect(saveHistorySeries).toHaveBeenCalledWith(
        historyDir,
        expect.objectContaining({
          attempts: [expect.objectContaining({ phase: 'measured', file: 'run-0001.json' })],
          completion: expect.objectContaining({ reason: 'artifact-error' }),
        }),
        outputDir,
      );
      expect(await readFile(join(outputDir, 'series.json'), 'utf8')).toBe('concurrent writer');
    },
  );

  it.each([0, 7])(
    'retains repeated workload status %s when history save fails',
    async (exitCode) => {
      const result = reportResult();
      jest
        .mocked(runCommandWithDependencies)
        .mockResolvedValue({ ...result, termination: { ...result.termination, exitCode } });
      const failure = new Error('history full');
      jest.mocked(saveHistorySeries).mockRejectedValue(failure);
      const outputDir = join(directory, 'series');
      expect(
        await executeRepeat({
          mode: 'repeat',
          command: { program: 'example', args: [] },
          historyDir,
          repeatOptions: { runs: 1, outputDir },
          reportOptions: {},
          noColor: true,
        }),
      ).toBe(exitCode || 1);
      expect(
        parseResult(await readFile(join(outputDir, 'run-0001.json'), 'utf8')).termination.exitCode,
      ).toBe(exitCode);
      expect(writeDiagnostic).toHaveBeenCalledWith(failure);
      expect(writeText).toHaveBeenCalledWith(
        process.stderr,
        expect.stringContaining('run-chart series'),
      );
    },
  );

  it('fails repeat preflight before any attempt', async () => {
    jest
      .mocked(prepareHistoryDirectory)
      .mockRejectedValue(
        new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Output overlaps history.'),
      );
    expect(
      await executeRepeat({
        mode: 'repeat',
        command: { program: 'example', args: [] },
        historyDir,
        repeatOptions: { runs: 1, outputDir: join(historyDir, 'series') },
        reportOptions: {},
        noColor: true,
      }),
    ).toBe(2);
    expect(runCommandWithDependencies).not.toHaveBeenCalled();
    expect(saveHistorySeries).not.toHaveBeenCalled();
  });
});

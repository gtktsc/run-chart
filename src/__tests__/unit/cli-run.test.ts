import { ERROR_CODES } from '@constants';
import { prepareRunArtifacts } from '@cli/artifacts';
import { createLiveDisplay } from '@cli/live';
import { writeDiagnostic, writeText } from '@cli/output';
import { executeRun } from '@cli/run';
import type { ParsedCli } from '@cli/types';
import { reportResult } from '@fixtures/report-result';
import { runCommandWithDependencies } from '@services/command/run';
import { RunChartError } from '@services/errors';
import { parseResult } from '@services/serialization/parse';
import { prepareTimeline } from '@services/timeline/write';

jest.mock('@services/command/run', () => ({ runCommandWithDependencies: jest.fn() }));
jest.mock('@services/timeline/write', () => ({ prepareTimeline: jest.fn() }));
jest.mock('@cli/artifacts', () => ({ prepareRunArtifacts: jest.fn() }));
jest.mock('@cli/live', () => ({ createLiveDisplay: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(),
  writeText: jest.fn(),
}));

const options = (): Extract<ParsedCli, { mode: 'run' }> => ({
  mode: 'run',
  command: { program: 'example', args: [] },
  runOptions: {},
  reportOptions: { summary: true },
  noColor: true,
});

describe('run command presentation and cleanup', () => {
  let intListeners: ReturnType<NodeJS.Process['listeners']>;
  let termListeners: ReturnType<NodeJS.Process['listeners']>;
  let tty: PropertyDescriptor | undefined;
  const live = { update: jest.fn(), stop: jest.fn() };
  const output = { publish: jest.fn(), dispose: jest.fn() };
  const dispose = jest.fn();
  const timeline = {
    partialPath: 'run.ndjson.partial',
    error: undefined,
    add: jest.fn(),
    finish: jest.fn(),
    abort: jest.fn(),
  };

  beforeEach(() => {
    jest.resetAllMocks();
    intListeners = process.listeners('SIGINT');
    termListeners = process.listeners('SIGTERM');
    tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: false, configurable: true });
    jest.mocked(createLiveDisplay).mockReturnValue(live);
    jest.mocked(prepareTimeline).mockResolvedValue(timeline);
    jest.mocked(prepareRunArtifacts).mockResolvedValue({
      result: undefined,
      stdio: ['ignore', 'ignore', 'ignore'],
      closeLogs: jest.fn(),
      dispose,
    });
    jest.mocked(runCommandWithDependencies).mockResolvedValue(reportResult());
  });

  afterEach(() => {
    if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
    else Reflect.deleteProperty(process.stderr, 'isTTY');
    expect(process.listeners('SIGINT')).toEqual(intListeners);
    expect(process.listeners('SIGTERM')).toEqual(termListeners);
  });

  it('prints completed measurements and keeps child logs after successful collection', async () => {
    expect(await executeRun(options())).toBe(0);
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('example build'),
    );
    expect(dispose).toHaveBeenCalledWith(false);
    expect(writeDiagnostic).not.toHaveBeenCalled();
    expect(live.stop).toHaveBeenCalled();
  });

  it('publishes validated JSON before reporting and releases command signal handlers before output', async () => {
    jest.mocked(prepareRunArtifacts).mockResolvedValue({
      result: output,
      stdio: ['ignore', 'ignore', 'ignore'],
      closeLogs: jest.fn(),
      dispose,
    });
    jest.mocked(writeText).mockImplementation(async () => {
      expect(parseResult(output.publish.mock.calls[0]![0] as string)).toEqual(reportResult());
      expect(process.listeners('SIGINT')).toEqual(intListeners);
      expect(process.listeners('SIGTERM')).toEqual(termListeners);
    });
    expect(
      await executeRun({ ...options(), output: 'run.json', runOptions: { stdio: 'quiet' } }),
    ).toBe(0);
    expect(prepareRunArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({ output: 'run.json', quiet: true }),
    );
    expect(dispose).toHaveBeenCalledWith(false);
  });

  it.each([0, 7])('preserves workload status %s when JSON publication fails', async (exitCode) => {
    const failure = new Error('publication failed');
    output.publish.mockRejectedValue(failure);
    jest.mocked(prepareRunArtifacts).mockResolvedValue({
      result: output,
      stdio: ['ignore', 'ignore', 'ignore'],
      closeLogs: jest.fn(),
      dispose,
    });
    const result = reportResult();
    jest
      .mocked(runCommandWithDependencies)
      .mockResolvedValue({ ...result, termination: { ...result.termination, exitCode } });
    expect(await executeRun({ ...options(), output: 'run.json' })).toBe(exitCode || 1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(writeText).toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledWith(false);
  });

  it.each([0, 7])('preserves workload status %s when report writing fails', async (exitCode) => {
    const failure = new Error('report pipe closed');
    jest.mocked(writeText).mockRejectedValue(failure);
    const result = reportResult();
    jest
      .mocked(runCommandWithDependencies)
      .mockResolvedValue({ ...result, termination: { ...result.termination, exitCode } });
    expect(await executeRun(options())).toBe(exitCode || 1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(dispose).toHaveBeenCalledWith(false);
  });

  it.each([0, 7])(
    'preserves workload status %s when final artifact cleanup fails',
    async (exitCode) => {
      const failure = new Error('cleanup failed');
      dispose.mockRejectedValue(failure);
      const result = reportResult();
      jest
        .mocked(runCommandWithDependencies)
        .mockResolvedValue({ ...result, termination: { ...result.termination, exitCode } });
      expect(await executeRun(options())).toBe(exitCode || 1);
      expect(writeDiagnostic).toHaveBeenCalledWith(failure);
      expect(writeText).toHaveBeenCalled();
    },
  );

  it('does not start the workload if output preparation fails', async () => {
    const failure = new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Output paths must differ.');
    jest.mocked(prepareRunArtifacts).mockRejectedValue(failure);
    expect(await executeRun(options())).toBe(2);
    expect(runCommandWithDependencies).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
  });

  it('discards child logs and aborts the timeline when a workload cannot start', async () => {
    const failure = new RunChartError(ERROR_CODES.NOT_FOUND, 'Command not found.');
    jest.mocked(runCommandWithDependencies).mockRejectedValue(failure);
    expect(await executeRun({ ...options(), timeline: 'run.ndjson' })).toBe(127);
    expect(timeline.abort).toHaveBeenCalledTimes(1);
    expect(timeline.finish).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledWith(true);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('keeps original start failure status when aborting an incomplete timeline also fails', async () => {
    const failure = new RunChartError(ERROR_CODES.NOT_EXECUTABLE, 'Command cannot execute.');
    const cleanupFailure = new Error('partial timeline cleanup failed');
    jest.mocked(runCommandWithDependencies).mockRejectedValue(failure);
    timeline.abort.mockRejectedValue(cleanupFailure);
    expect(await executeRun({ ...options(), timeline: 'run.ndjson' })).toBe(126);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(writeDiagnostic).toHaveBeenCalledWith(cleanupFailure);
    expect(dispose).toHaveBeenCalledWith(true);
  });

  it('finalizes a successful timeline with every sampled observation', async () => {
    const result = reportResult();
    jest
      .mocked(runCommandWithDependencies)
      .mockImplementation(async (_command, _options, dependencies) => {
        for (const [index, sample] of result.samples.entries())
          dependencies!.onSample!(sample, index + 1);
        return result;
      });
    expect(await executeRun({ ...options(), timeline: 'run.ndjson' })).toBe(0);
    expect(timeline.add).toHaveBeenCalledTimes(result.samples.length);
    expect(timeline.add).toHaveBeenLastCalledWith(result.samples.at(-1), result.samples.length);
    expect(timeline.finish).toHaveBeenCalledWith(result);
    expect(timeline.abort).not.toHaveBeenCalled();
    expect(prepareRunArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({ otherPaths: ['run.ndjson', 'run.ndjson.partial'] }),
    );
  });

  it('reports a timeline finalization failure while retaining the completed result', async () => {
    const failure = new Error('timeline cannot publish');
    timeline.finish.mockRejectedValue(failure);
    expect(await executeRun({ ...options(), timeline: 'run.ndjson' })).toBe(1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(timeline.abort).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledWith(false);
    expect(writeText).toHaveBeenCalled();
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)(
    'preserves %s received during preparation when execution then fails',
    async (signal, status) => {
      jest.mocked(runCommandWithDependencies).mockImplementation(async (_command, config) => {
        process.emit(signal);
        expect(config!.signal!.aborted).toBe(true);
        expect(config!.signal!.reason).toBe(signal);
        throw new RunChartError(ERROR_CODES.ABORTED, 'Interrupted before start.');
      });
      expect(await executeRun(options())).toBe(status);
      expect(dispose).toHaveBeenCalledWith(true);
    },
  );

  it('forwards active command interrupts and resumes controller cancellation after unsubscribe', async () => {
    const forwarded = jest.fn();
    jest
      .mocked(runCommandWithDependencies)
      .mockImplementation(async (_command, config, dependencies) => {
        const unsubscribe = dependencies!.subscribeInterrupt!(forwarded);
        process.emit('SIGTERM');
        expect(forwarded).toHaveBeenCalledWith('SIGTERM');
        expect(config!.signal!.aborted).toBe(false);
        unsubscribe();
        process.emit('SIGINT');
        expect(forwarded).toHaveBeenCalledTimes(1);
        expect(config!.signal!.reason).toBe('SIGINT');
        throw new Error('command interrupted');
      });
    expect(await executeRun(options())).toBe(143);
    expect(dispose).toHaveBeenCalledWith(true);
  });

  it.each([false, true])(
    'updates live display only for terminal output (isTTY=%s)',
    async (isTTY) => {
      Object.defineProperty(process.stderr, 'isTTY', { value: isTTY, configurable: true });
      jest
        .mocked(runCommandWithDependencies)
        .mockImplementation(async (_command, _options, dependencies) => {
          dependencies!.onSample?.(reportResult().samples[0]!, 1);
          return reportResult();
        });
      expect(await executeRun({ ...options(), live: true })).toBe(0);
      expect(live.update).toHaveBeenCalledTimes(isTTY ? 1 : 0);
    },
  );
});

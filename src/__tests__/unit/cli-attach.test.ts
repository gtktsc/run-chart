import { ERROR_CODES } from '@constants';
import { executeAttach } from '@cli/attach';
import { createLiveDisplay } from '@cli/live';
import { writeDiagnostic, writeText } from '@cli/output';
import type { ParsedCli } from '@cli/types';
import { reportResult } from '@fixtures/report-result';
import type { ObservationResult, ObservationStopReason } from '@model/observation';
import { RunChartError } from '@services/errors';
import { observeProcessWithDependencies } from '@services/observation/process';
import { prepareTextFile } from '@services/serialization/files';
import { parseObservationResult } from '@services/serialization/observation';

jest.mock('@services/observation/process', () => ({ observeProcessWithDependencies: jest.fn() }));
jest.mock('@services/serialization/files', () => ({ prepareTextFile: jest.fn() }));
jest.mock('@cli/live', () => ({ createLiveDisplay: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(),
  writeText: jest.fn(),
}));

const observationResult = (
  reason: ObservationStopReason = 'duration-elapsed',
): ObservationResult => {
  const { termination: _termination, ...measurement } = reportResult();
  return {
    ...measurement,
    kind: 'observation',
    target: { pid: 42, processId: 'a'.repeat(64) },
    observation: { reason, requestedDurationMs: 1000 },
  };
};
const options = (): Extract<ParsedCli, { mode: 'attach' }> => ({
  mode: 'attach',
  target: { pid: 42, durationMs: 1000 },
  observationOptions: { intervalMs: 250 },
  reportOptions: { summary: true },
  noColor: true,
});
const emptySamples = {
  [Symbol.asyncIterator]: () => ({ next: async () => ({ value: undefined, done: true as const }) }),
};

describe('attach command lifecycle', () => {
  let intListeners: ReturnType<NodeJS.Process['listeners']>;
  let termListeners: ReturnType<NodeJS.Process['listeners']>;
  let tty: PropertyDescriptor | undefined;
  const live = { update: jest.fn(), stop: jest.fn() };
  const output = { publish: jest.fn(), dispose: jest.fn() };

  beforeEach(() => {
    jest.resetAllMocks();
    intListeners = process.listeners('SIGINT');
    termListeners = process.listeners('SIGTERM');
    tty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: false, configurable: true });
    jest.mocked(createLiveDisplay).mockReturnValue(live);
    jest.mocked(prepareTextFile).mockResolvedValue(output);
    jest.mocked(observeProcessWithDependencies).mockReturnValue({
      result: Promise.resolve(observationResult()),
      samples: emptySamples,
    });
  });

  afterEach(() => {
    expect(process.listeners('SIGINT')).toEqual(intListeners);
    expect(process.listeners('SIGTERM')).toEqual(termListeners);
    if (tty) Object.defineProperty(process.stderr, 'isTTY', tty);
    else Reflect.deleteProperty(process.stderr, 'isTTY');
  });

  it('publishes a validated observation and reports without fabricating target exit status', async () => {
    expect(await executeAttach({ ...options(), output: 'observation.json' })).toBe(0);
    const json = output.publish.mock.calls[0]![0] as string;
    expect(parseObservationResult(json)).toEqual(observationResult());
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('duration-elapsed'),
    );
    expect(writeText).not.toHaveBeenCalledWith(process.stderr, expect.stringContaining('exit 0'));
    expect(output.dispose).toHaveBeenCalledTimes(1);
    expect(live.stop).toHaveBeenCalled();
  });

  it.each([
    ['duration-elapsed', 0],
    ['requested-stop', 0],
    ['target-exited', 0],
    ['identity-changed', 1],
  ] as const)('returns %s observation status %s without output file', async (reason, status) => {
    jest.mocked(observeProcessWithDependencies).mockReturnValue({
      result: Promise.resolve(observationResult(reason)),
      samples: emptySamples,
    });
    expect(await executeAttach(options())).toBe(status);
    expect(prepareTextFile).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(process.stderr, expect.stringContaining(reason));
  });

  it('reports unavailable targets as failure without claiming target termination', async () => {
    const result = observationResult('target-unavailable');
    jest.mocked(observeProcessWithDependencies).mockReturnValue({
      result: Promise.resolve({
        ...result,
        target: { ...result.target, processId: null },
        samples: [],
        history: { collected: 0, retained: 0, dropped: 0, fromElapsedMs: null, toElapsedMs: null },
        summary: {
          ...result.summary,
          averageCpuPercent: null,
          maxCpuPercent: null,
          maxObservedRssBytes: null,
          maxObservedProcessCount: 0,
          cpuCoveredMs: 0,
          cpuCoverageRatio: 0,
          cpuPartialIntervals: 0,
        },
        measurement: {
          ...result.measurement,
          cpuQuality: 'unavailable',
          rssQuality: 'unavailable',
        },
      }),
      samples: emptySamples,
    });
    expect(await executeAttach(options())).toBe(1);
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('target-unavailable'),
    );
  });

  it('refuses output preparation failures before observing a process', async () => {
    const failure = new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Invalid output.');
    jest.mocked(prepareTextFile).mockRejectedValue(failure);
    expect(await executeAttach({ ...options(), output: 'invalid' })).toBe(2);
    expect(observeProcessWithDependencies).not.toHaveBeenCalled();
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(live.stop).toHaveBeenCalled();
  });

  it('keeps report available when publication fails and cleans up prepared output', async () => {
    const failure = new Error('publish failed');
    output.publish.mockRejectedValue(failure);
    expect(await executeAttach({ ...options(), output: 'observation.json' })).toBe(1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(writeText).toHaveBeenCalledWith(
      process.stderr,
      expect.stringContaining('duration-elapsed'),
    );
    expect(output.dispose).toHaveBeenCalledTimes(1);
  });

  it('returns failure when artifact cleanup fails after successful reporting', async () => {
    const failure = new Error('cleanup failed');
    output.dispose.mockRejectedValue(failure);
    expect(await executeAttach({ ...options(), output: 'observation.json' })).toBe(1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(output.publish).toHaveBeenCalled();
  });

  it('disposes prepared output and stops live display on backend failure', async () => {
    const failure = new RunChartError(ERROR_CODES.PREFLIGHT, 'Backend unavailable.');
    jest.mocked(observeProcessWithDependencies).mockImplementation(() => ({
      result: Promise.reject(failure),
      samples: emptySamples,
    }));
    expect(await executeAttach({ ...options(), output: 'observation.json' })).toBe(1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
    expect(output.publish).not.toHaveBeenCalled();
    expect(output.dispose).toHaveBeenCalledTimes(1);
    expect(live.stop).toHaveBeenCalled();
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)(
    'stops observation on %s and preserves its status across later signals',
    async (signal, status) => {
      const kill = jest.spyOn(process, 'kill');
      try {
        jest.mocked(observeProcessWithDependencies).mockImplementation((_target, config) => {
          process.emit(signal);
          process.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
          expect(config!.signal!.aborted).toBe(true);
          expect(config!.signal!.reason).toBe(signal);
          return {
            result: Promise.resolve(observationResult('requested-stop')),
            samples: emptySamples,
          };
        });
        expect(await executeAttach(options())).toBe(status);
        expect(kill).not.toHaveBeenCalled();
      } finally {
        kill.mockRestore();
      }
    },
  );

  it.each([false, true])('updates live display only with a TTY (isTTY=%s)', async (isTTY) => {
    Object.defineProperty(process.stderr, 'isTTY', { value: isTTY, configurable: true });
    jest
      .mocked(observeProcessWithDependencies)
      .mockImplementation((_target, _config, dependencies) => {
        dependencies!.onSample?.(observationResult().samples[0]!, 1);
        return { result: Promise.resolve(observationResult()), samples: emptySamples };
      });
    expect(await executeAttach({ ...options(), live: true })).toBe(0);
    expect(live.update).toHaveBeenCalledTimes(isTTY ? 1 : 0);
    expect(createLiveDisplay).toHaveBeenCalledWith(process.stderr, true);
  });
});

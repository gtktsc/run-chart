import { ERROR_CODES } from '@constants';
import { prepareRunArtifacts } from '@cli/artifacts';
import { writeDiagnostic, writeText } from '@cli/output';
import { executeRun } from '@cli/run';
import { reportResult } from '@fixtures/report-result';
import { runCommandWithDependencies } from '@services/command/run';
import { RunChartError } from '@services/errors';
import { prepareTimeline } from '@services/timeline/write';

jest.mock('@services/command/run', () => ({ runCommandWithDependencies: jest.fn() }));
jest.mock('@services/timeline/write', () => ({ prepareTimeline: jest.fn() }));
jest.mock('@cli/artifacts', () => ({ prepareRunArtifacts: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(async () => undefined),
  writeText: jest.fn(async () => undefined),
}));

describe('timeline failure during a command', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([0, 7])(
    'warns before child completion without blocking it; preserves exit %s',
    async (exitCode) => {
      const fault = new RunChartError(ERROR_CODES.IO, 'Cannot access timeline file');
      let failed = false;
      const writer = Object.defineProperty(
        {
          partialPath: 'archive.ndjson.partial',
          error: undefined as RunChartError | undefined,
          add: jest.fn(() => {
            failed = true;
          }),
          finish: jest.fn(async () => {
            throw fault;
          }),
          abort: jest.fn(async () => undefined),
        },
        'error',
        { enumerable: true, configurable: true, get: () => (failed ? fault : undefined) },
      );
      jest.mocked(prepareTimeline).mockResolvedValue(writer);
      const dispose = jest.fn(async () => undefined);
      jest.mocked(prepareRunArtifacts).mockResolvedValue({
        result: undefined,
        stdio: ['ignore', 'ignore', 'ignore'],
        closeLogs: jest.fn(async () => undefined),
        dispose,
      });
      // A blocked diagnostic destination must not delay the workload or collector.
      jest.mocked(writeDiagnostic).mockImplementation(() => new Promise(() => {}));
      jest
        .mocked(runCommandWithDependencies)
        .mockImplementation(async (_command, _options, dependencies) => {
          const result = reportResult();
          dependencies!.onSample!(result.samples[0]!, 1);
          expect(writeDiagnostic).toHaveBeenCalledTimes(1);
          const error = jest.mocked(writeDiagnostic).mock.calls[0]![0] as Error;
          expect(error.message).toContain('archive.ndjson.partial');
          expect(error.message).toContain('continues');
          dependencies!.onSample!(result.samples[1]!, 2);
          expect(writeDiagnostic).toHaveBeenCalledTimes(1);
          return { ...result, termination: { ...result.termination, exitCode } };
        });
      const result = await executeRun({
        mode: 'run',
        command: { program: 'example', args: [] },
        runOptions: {},
        reportOptions: { summary: true },
        noColor: true,
        timeline: 'archive.ndjson',
      });
      expect(result).toBe(exitCode || 1);
      expect(writeDiagnostic).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(dispose).toHaveBeenCalledWith(false);
      expect(writer.abort).not.toHaveBeenCalled();
    },
  );
});

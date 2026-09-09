import { ERROR_CODES, TOOL_VERSION } from '@constants';
import { executeAttach } from '@cli/attach';
import { doctorReport } from '@cli/doctor';
import { executeCli } from '@cli/execute';
import { writeDiagnostic, writeText } from '@cli/output';
import { executeRepeat } from '@cli/repeat';
import { executeRun } from '@cli/run';
import { executeCompare, executeShow } from '@cli/saved';
import { RunChartError } from '@services/errors';

jest.mock('@cli/doctor', () => ({ doctorReport: jest.fn() }));
jest.mock('@cli/run', () => ({ executeRun: jest.fn() }));
jest.mock('@cli/attach', () => ({ executeAttach: jest.fn() }));
jest.mock('@cli/repeat', () => ({ executeRepeat: jest.fn() }));
jest.mock('@cli/saved', () => ({ executeCompare: jest.fn(), executeShow: jest.fn() }));
jest.mock('@cli/output', () => ({
  ...jest.requireActual('@cli/output'),
  writeDiagnostic: jest.fn(),
  writeText: jest.fn(),
}));

describe('CLI command dispatch', () => {
  beforeEach(() => jest.resetAllMocks());

  it('prints command help and version on stdout', async () => {
    expect(await executeCli(['attach', '--help'])).toBe(0);
    expect(writeText).toHaveBeenLastCalledWith(
      process.stdout,
      expect.stringContaining('--duration'),
    );
    expect(await executeCli(['--version'])).toBe(0);
    expect(writeText).toHaveBeenLastCalledWith(process.stdout, `${TOOL_VERSION}\n`);
    expect(writeDiagnostic).not.toHaveBeenCalled();
  });

  it('waits for the backend diagnosis before printing it', async () => {
    jest.mocked(doctorReport).mockResolvedValue('Backend available\n');
    expect(await executeCli(['doctor'])).toBe(0);
    expect(writeText).toHaveBeenCalledWith(process.stdout, 'Backend available\n');
  });

  it('passes literal workload arguments and preserves workload status', async () => {
    jest.mocked(executeRun).mockResolvedValue(7);
    expect(await executeCli(['--', 'node', '--help'])).toBe(7);
    expect(executeRun).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'run',
        command: { program: 'node', args: ['--help'] },
      }),
    );
  });

  it('preserves observation and series statuses', async () => {
    jest.mocked(executeAttach).mockResolvedValue(143);
    expect(await executeCli(['attach', '--pid', '42', '--duration', '1000'])).toBe(143);
    expect(executeAttach).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { pid: 42, durationMs: 1000 },
      }),
    );
    jest.mocked(executeRepeat).mockResolvedValue(124);
    expect(
      await executeCli(['repeat', '--runs', '2', '--output-dir', 'results', '--', 'node']),
    ).toBe(124);
    expect(executeRepeat).toHaveBeenCalledWith(
      expect.objectContaining({
        repeatOptions: expect.objectContaining({ runs: 2, outputDir: 'results' }),
      }),
    );
  });

  it('returns comparison check status and successful saved-report status', async () => {
    jest.mocked(executeCompare).mockResolvedValue(4);
    expect(await executeCli(['compare', 'baseline.json', 'candidate.json'])).toBe(4);
    expect(executeCompare).toHaveBeenCalledWith(
      expect.objectContaining({
        baseline: 'baseline.json',
        candidate: 'candidate.json',
      }),
    );
    expect(await executeCli(['show', 'run.json', '--format', 'csv'])).toBe(0);
    expect(executeShow).toHaveBeenCalledWith(
      expect.objectContaining({ file: 'run.json', format: 'csv' }),
    );
  });

  it('reports invalid arguments before starting a workload', async () => {
    expect(await executeCli(['run', '--unknown'])).toBe(2);
    expect(writeDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({ code: ERROR_CODES.INVALID_ARGUMENT }),
    );
    expect(executeRun).not.toHaveBeenCalled();
  });

  it('reports asynchronous dispatch failures with their classified status', async () => {
    const failure = new RunChartError(ERROR_CODES.NOT_FOUND, 'Command not found.');
    jest.mocked(executeRun).mockRejectedValue(failure);
    expect(await executeCli(['--', 'missing'])).toBe(127);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
  });

  it('reports presentation errors instead of claiming successful output', async () => {
    const failure = new Error('destination closed');
    jest.mocked(writeText).mockRejectedValue(failure);
    expect(await executeCli(['--version'])).toBe(1);
    expect(writeDiagnostic).toHaveBeenCalledWith(failure);
  });
});

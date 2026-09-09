import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { diagnosticText, presentationForStream, resultExitCode } from '@cli/output';
import { RunChartError } from '@services/errors';

describe('CLI stream policy', () => {
  it('uses the report stream, environment and explicit switch', () => {
    const terminal = { isTTY: true as const, columns: 120 };
    expect(presentationForStream({}, terminal, false, {})).toEqual({
      width: 120,
      compact: false,
      color: true,
    });
    expect(presentationForStream({}, { isTTY: false as never, columns: 200 }, false, {})).toEqual({
      width: 80,
      compact: false,
      color: false,
    });
    expect(presentationForStream({}, terminal, true, {}).color).toBe(false);
    expect(presentationForStream({}, terminal, false, { NO_COLOR: '' }).color).toBe(false);
    expect(presentationForStream({}, terminal, false, { TERM: 'dumb' }).color).toBe(false);
    expect(presentationForStream({}, { isTTY: true, columns: 10 }, false, {})).toMatchObject({
      width: 20,
      compact: true,
    });
    expect(presentationForStream({ width: 60 }, terminal, false, {}).width).toBe(60);
  });
  it('strips controls and does not reveal nested system causes', () => {
    const output = diagnosticText(
      new RunChartError(ERROR_CODES.IO, '\u001b[31mBad\nfile', { cause: new Error('SECRET') }),
    );
    expect(output).not.toContain('SECRET');
    expect(output).not.toContain('\u001b');
    expect(output.split('\n')).toHaveLength(2);
  });
  it('preserves nonzero exits and requested interrupt over actual SIGKILL', () => {
    const result = (termination: RunResult['termination']) =>
      resultExitCode({ termination } as RunResult);
    expect(
      result({
        exitCode: 7,
        signal: null,
        interrupted: false,
        requestedSignal: null,
        escalated: false,
      }),
    ).toBe(7);
    expect(
      result({
        exitCode: null,
        signal: 'SIGTERM',
        interrupted: false,
        requestedSignal: null,
        escalated: false,
      }),
    ).toBe(143);
    expect(
      result({
        exitCode: null,
        signal: 'SIGKILL',
        interrupted: true,
        requestedSignal: 'SIGINT',
        escalated: true,
      }),
    ).toBe(130);
  });
});

import type { RunResult } from '@model';
import { presentationForStream, resultExitCode } from '@cli/output';
import { parseCli } from '@cli/parse';
import { normalizeRunOptions } from '@services/validation/options';

describe('extended CLI contracts', () => {
  it('accepts explicit run while preserving command names and literal arguments', () => {
    expect(
      parseCli(['run', '--cwd', 'a b', '--timeout', '300', '--summary', '--', 'show', '--help']),
    ).toMatchObject({
      mode: 'run',
      command: { program: 'show', args: ['--help'], cwd: 'a b' },
      runOptions: { timeoutMs: 300 },
      reportOptions: { summary: true },
    });
    expect(parseCli(['--', 'run']).mode).toBe('run');
  });
  it.each(['run', 'show', 'compare', 'doctor'])(
    'offers command-specific help for %s',
    (command) => {
      expect(parseCli([command, '-h'])).toEqual({ mode: 'help', command });
      expect(parseCli([command, '-V'])).toEqual({ mode: 'version' });
    },
  );
  it('accepts offline formats, comparison and diagnostics', () => {
    expect(parseCli(['show', 'a.json', '--format', 'csv'])).toMatchObject({
      mode: 'show',
      format: 'csv',
    });
    expect(parseCli(['compare', 'a.json', 'b.json'])).toMatchObject({
      mode: 'compare',
      baseline: 'a.json',
      candidate: 'b.json',
    });
    expect(parseCli(['doctor'])).toEqual({ mode: 'doctor' });
  });
  it.each([
    ['run', '--summary', '--compact', '--', 'node'],
    ['run', '--cwd', '', '--', 'node'],
    ['run', '--timeout', '0', '--', 'node'],
    ['run', '--timeout', '2147483648', '--', 'node'],
    ['show', 'a.json', '--format', 'yaml'],
    ['show', 'a.json', '--format', 'json', '--no-color'],
    ['show', 'a.json', '--format', 'csv', '--width', '80'],
    ['show', 'a.json', '--format', 'csv', '--summary'],
    ['compare', 'a.json'],
    ['compare', 'a.json', 'b.json', '--', 'node'],
    ['doctor', '--', 'node'],
    ['doctor', 'extra'],
  ])('rejects incompatible or invalid options %j', (...args) => {
    expect(() => parseCli(args)).toThrow();
  });
  it('validates timeout before spawning and leaves it disabled by default', () => {
    expect(normalizeRunOptions({}).timeoutMs).toBeUndefined();
    for (const timeoutMs of [0, -1, 1.5, NaN, Infinity, 2147483648])
      expect(() => normalizeRunOptions({ timeoutMs })).toThrow();
    expect(normalizeRunOptions({ timeoutMs: 2147483647 }).timeoutMs).toBe(2147483647);
  });
  it('preserves summary in narrow terminal policy without forcing compact', () => {
    expect(
      presentationForStream({ summary: true }, { isTTY: true, columns: 20 }, false, {}),
    ).toMatchObject({ summary: true, compact: false });
  });
  it('gives timeout status precedence over its requested SIGTERM and actual leader code', () => {
    expect(
      resultExitCode({
        termination: {
          exitCode: 0,
          signal: null,
          interrupted: true,
          requestedSignal: 'SIGTERM',
          escalated: false,
          timedOut: true,
        },
      } as RunResult),
    ).toBe(124);
  });
});

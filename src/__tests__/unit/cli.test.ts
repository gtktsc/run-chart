import { parseCli } from '@cli/parse';
import { normalizeRunOptions, validateCommand } from '@services/validation/options';

describe('CLI argument boundary', () => {
  it('keeps every child argument literal after the first separator', () => {
    expect(
      parseCli(['--interval', '100', '--', 'node', 'a b', '$(touch x)', '--', '--compact']),
    ).toMatchObject({
      mode: 'run',
      command: { program: 'node', args: ['a b', '$(touch x)', '--', '--compact'] },
      runOptions: { intervalMs: 100 },
    });
  });
  it.each([
    [],
    ['node'],
    ['--wat'],
    ['--interval', 'NaN', '--', 'node'],
    ['--interval', '99', '--', 'node'],
    ['--max-samples', '2.5', '--', 'node'],
    ['--width', '241', '--', 'node'],
    ['show', 'x', '--output', 'y'],
  ])('rejects invalid arguments %j', (...args) => {
    expect(() => parseCli(args as string[])).toThrow();
  });
  it('limits show to a file and presentation settings', () => {
    expect(parseCli(['show', 'build.json', '--compact', '--no-color'])).toMatchObject({
      mode: 'show',
      file: 'build.json',
      reportOptions: { compact: true },
      noColor: true,
    });
  });
  it('accepts help and version without command', () => {
    expect(parseCli(['--help']).mode).toBe('help');
    expect(parseCli(['--version']).mode).toBe('version');
  });
});

describe('library options boundary', () => {
  it('rejects malformed commands before execution', () => {
    expect(() => validateCommand({ program: 'x', args: [3] } as never)).toThrow();
    expect(() => validateCommand({ program: 'x', args: Array<string>(2) })).toThrow();
    expect(() => validateCommand({ program: 'x\0', args: [] })).toThrow();
    expect(() => validateCommand({ program: 'x', args: [], env: { 'BAD=KEY': 'x' } })).toThrow();
  });
  it('defaults and bounds finite integers', () => {
    expect(normalizeRunOptions({})).toMatchObject({
      intervalMs: 250,
      maxSamples: 20000,
      stdio: 'inherit',
    });
    for (const intervalMs of [Infinity, NaN, 99, 60001, 100.5])
      expect(() => normalizeRunOptions({ intervalMs })).toThrow();
  });
});

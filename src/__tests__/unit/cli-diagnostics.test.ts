import { parseCli } from '@cli/parse';

describe('actionable argument errors', () => {
  it('distinguishes a misspelled option from its missing value', () => {
    expect(() => parseCli(['run', '--ouput', 'private-value', '--', 'node'])).toThrow(
      'Unknown option --ouput. Did you mean --output?',
    );
    expect(() => parseCli(['run', '--output'])).toThrow('--output requires a value.');
  });
  it('keeps invalid positional values private and child options literal', () => {
    try {
      parseCli(['doctor', 'private-position']);
    } catch (error) {
      expect((error as Error).message).toContain('doctor does not accept positional arguments');
      expect((error as Error).message).not.toContain('private-position');
    }
    expect(parseCli(['--', 'node', '--ouput'])).toMatchObject({ command: { args: ['--ouput'] } });
    expect(() => parseCli(['show', 'result.json', '--timeout', 'private-value'])).toThrow(
      'Unknown option --timeout.',
    );
  });
});

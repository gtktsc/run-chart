import { ERROR_CODES } from '@constants';
import type { CommandSpec } from '@model';
import { validateCommand } from '@services/validation/options';

describe('command environment validation', () => {
  it.each([null, [], 'value', 0])('preserves the field path for non-object env %p', (env) => {
    const command = { program: 'node', args: [], env } as unknown as CommandSpec;

    expect(() => validateCommand(command)).toThrow(
      expect.objectContaining({
        code: ERROR_CODES.INVALID_ARGUMENT,
        path: 'command.env',
        message: 'env must be an object of string overrides.',
      }),
    );
  });

  it.each([
    { '': 'value' },
    { 'BAD=KEY': 'value' },
    { 'BAD\0KEY': 'value' },
    { KEY: 'bad\0value' },
    { KEY: 1 },
  ])('preserves the field path for invalid environment entries %p', (env) => {
    const command = { program: 'node', args: [], env } as unknown as CommandSpec;

    expect(() => validateCommand(command)).toThrow(
      expect.objectContaining({
        code: ERROR_CODES.INVALID_ARGUMENT,
        path: 'command.env',
        message: 'env contains an invalid key or value.',
      }),
    );
  });

  it('accepts empty strings and omitted overrides without changing the environment', () => {
    const env = Object.freeze({ EMPTY: '', UNSET: undefined, VALUE: 'value' });
    const command = { program: 'node', args: [], env };

    expect(() => validateCommand(command)).not.toThrow();
    expect(command.env).toBe(env);
    expect(env).toEqual({ EMPTY: '', UNSET: undefined, VALUE: 'value' });
  });
});

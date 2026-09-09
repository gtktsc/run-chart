import { backendFailureReason } from '@helpers/backend-error';

describe('private backend diagnostics', () => {
  it.each([
    [{ code: 'EPERM', message: 'private-command' }, 'Access denied'],
    [{ cause: { code: 'ENOENT', message: 'private-path' } }, 'missing'],
    [{ message: 'Process helper timed out.' }, 'timed out'],
    [{ message: 'Own process metrics are unavailable.' }, 'valid process metrics'],
  ])('explains the failure without raw details', (cause, expected) => {
    const reason = backendFailureReason(cause);
    expect(reason).toContain(expected);
    expect(reason).not.toContain('private');
  });
  it('bounds circular and unknown error causes', () => {
    const error: { cause?: unknown } = {};
    error.cause = error;
    expect(backendFailureReason(error)).toBe('The backend could not provide a valid observation.');
  });
});

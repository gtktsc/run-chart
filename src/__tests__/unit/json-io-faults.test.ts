import { link, lstat, open, unlink } from 'node:fs/promises';

import { ERROR_CODES, MAX_JSON_BYTES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { readResultFile, writeResultFile } from '@services/serialization/files';

jest.mock('node:fs/promises', () => ({
  open: jest.fn(),
  lstat: jest.fn(),
  link: jest.fn(),
  unlink: jest.fn(),
}));

describe('file I/O faults', () => {
  const handle = () => ({
    stat: jest.fn(async () => ({ isFile: () => true, size: 0 })),
    read: jest.fn(async (buffer: Buffer) => ({ bytesRead: buffer.length, buffer })),
    close: jest.fn(async () => undefined),
    writeFile: jest.fn(async () => undefined),
    sync: jest.fn(async () => undefined),
  });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(lstat).mockRejectedValue(Object.assign(new Error('absent'), { code: 'ENOENT' }));
  });

  it('bounds a file that keeps growing after its initial stat and closes the descriptor', async () => {
    const file = handle();
    jest.mocked(open).mockResolvedValue(file as unknown as Awaited<ReturnType<typeof open>>);
    await expect(readResultFile('growing.json')).rejects.toMatchObject({
      code: ERROR_CODES.FILE_TOO_LARGE,
    });
    expect(file.read.mock.calls.reduce((bytes, [buffer]) => bytes + buffer.length, 0)).toBe(
      MAX_JSON_BYTES + 1,
    );
    expect(file.close).toHaveBeenCalledTimes(1);
  });

  it('retains the original file-exists error if the temporary file was already removed', async () => {
    const file = handle();
    jest.mocked(open).mockResolvedValue(file as unknown as Awaited<ReturnType<typeof open>>);
    jest.mocked(link).mockRejectedValue(Object.assign(new Error('exists'), { code: 'EEXIST' }));
    jest.mocked(unlink).mockRejectedValue(Object.assign(new Error('gone'), { code: 'ENOENT' }));
    await expect(writeResultFile('result.json', reportResult())).rejects.toMatchObject({
      code: ERROR_CODES.FILE_EXISTS,
    });
    expect(file.close).toHaveBeenCalledTimes(1);
  });

  it('reports temporary cleanup failures with a stable error', async () => {
    const file = handle();
    jest.mocked(open).mockResolvedValue(file as unknown as Awaited<ReturnType<typeof open>>);
    jest.mocked(link).mockResolvedValue(undefined);
    jest.mocked(unlink).mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(writeResultFile('result.json', reportResult())).rejects.toMatchObject({
      code: ERROR_CODES.IO,
    });
  });
});

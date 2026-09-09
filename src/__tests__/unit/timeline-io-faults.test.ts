import { link, lstat, open, unlink } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import { reportResult } from '@fixtures/report-result';
import { prepareTimeline } from '@services/timeline/write';

jest.mock('node:fs/promises', () => ({
  open: jest.fn(),
  link: jest.fn(),
  unlink: jest.fn(),
  lstat: jest.fn(),
}));

const handle = () => ({
  close: jest.fn(async () => undefined),
  writeFile: jest.fn(async (_line: string, _encoding: string): Promise<void> => undefined),
  sync: jest.fn(async () => undefined),
});

describe('timeline I/O faults', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(lstat).mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
  });

  it('bounds the active write plus waiting samples when disk cannot keep up', async () => {
    const file = handle();
    let release!: () => void;
    file.writeFile.mockResolvedValueOnce(undefined).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    jest.mocked(open).mockResolvedValue(file as unknown as Awaited<ReturnType<typeof open>>);
    const writer = await prepareTimeline('slow.ndjson', { maxQueuedBytes: 700 });
    expect(() =>
      reportResult().samples.forEach((sample, index) => writer.add(sample, index + 1)),
    ).not.toThrow();
    release();
    await expect(writer.finish(reportResult())).rejects.toMatchObject({
      code: ERROR_CODES.IO,
      message: expect.stringContaining('overflow'),
    });
    expect(file.writeFile.mock.calls).toHaveLength(2);
    expect(file.close).toHaveBeenCalledTimes(1);
    expect(link).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });

  it('retains incomplete data on ENOSPC without rejecting the sample callback', async () => {
    const file = handle();
    file.writeFile
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
    jest.mocked(open).mockResolvedValue(file as unknown as Awaited<ReturnType<typeof open>>);
    const writer = await prepareTimeline('full.ndjson');
    expect(() => writer.add(reportResult().samples[0]!, 1)).not.toThrow();
    await expect(writer.finish(reportResult())).rejects.toMatchObject({ code: ERROR_CODES.IO });
    expect(file.close).toHaveBeenCalledTimes(1);
    expect(link).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });
});

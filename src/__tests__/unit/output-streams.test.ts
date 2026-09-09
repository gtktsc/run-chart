import { Writable } from 'node:stream';

import { ERROR_CODES } from '@constants';
import { writeDiagnostic, writeText } from '@cli/output';
import { RunChartError } from '@services/errors';

describe('CLI stream completion and failures', () => {
  it('waits for the stream callback and then removes its temporary error listener', async () => {
    let complete: ((error?: Error | null) => void) | undefined;
    let text = '';
    const stream = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        text += chunk.toString('utf8');
        complete = callback;
      },
    });
    let settled = false;
    const writing = writeText(stream, 'complete report\n').then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(text).toBe('complete report\n');
    expect(stream.listenerCount('error')).toBe(1);
    complete!();
    await writing;
    expect(settled).toBe(true);
    expect(stream.listenerCount('error')).toBe(0);
    stream.destroy();
  });

  it('rejects a stream write failure and consumes its subsequent native error event', async () => {
    const failure = new Error('disk full');
    const stream = new Writable({ write: (_chunk, _encoding, callback) => callback(failure) });
    await expect(writeText(stream, 'report')).rejects.toBe(failure);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(stream.destroyed).toBe(true);
    expect(stream.listenerCount('error')).toBe(0);
  });

  it('rejects an emitted error even if the pending write has no callback yet', async () => {
    let complete: ((error?: Error | null) => void) | undefined;
    const stream = new Writable({
      write: (_chunk, _encoding, callback) => {
        complete = callback;
      },
    });
    const failure = new Error('destination disconnected');
    const writing = writeText(stream, 'report');
    stream.emit('error', failure);
    await expect(writing).rejects.toBe(failure);
    complete!();
    expect(stream.listenerCount('error')).toBe(0);
    stream.destroy();
  });

  it('writes stable sanitized diagnostics without private system causes', async () => {
    const chunks: string[] = [];
    const write = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk, callback: unknown) => {
        chunks.push(String(chunk));
        if (typeof callback === 'function') callback();
        return true;
      });
    try {
      await writeDiagnostic(
        new RunChartError(ERROR_CODES.IO, 'Cannot write artifact.', {
          cause: new Error('private filesystem details'),
        }),
      );
      await writeDiagnostic(new Error('private command arguments'));
      expect(chunks).toEqual([
        'run-chart: ERR_RUN_CHART_IO: Cannot write artifact.\n',
        'run-chart: ERR_RUN_CHART_INTERNAL: The tool could not complete the operation.\n',
      ]);
    } finally {
      write.mockRestore();
    }
  });

  it('does not replace the original failure when the diagnostic destination is closed', async () => {
    const originalListeners = process.stderr.listeners('error');
    const failure = new Error('stderr closed');
    const write = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((_chunk, callback: unknown) => {
        if (typeof callback === 'function') callback(failure);
        process.stderr.emit('error', failure);
        return false;
      });
    try {
      await expect(
        writeDiagnostic(new RunChartError(ERROR_CODES.NOT_FOUND, 'Command not found.')),
      ).resolves.toBeUndefined();
      expect(process.stderr.listeners('error')).toEqual(originalListeners);
    } finally {
      write.mockRestore();
    }
  });
});

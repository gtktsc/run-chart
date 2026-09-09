import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';

import { createLiveDisplay } from '@cli/live';
import { reportResult } from '@fixtures/report-result';

describe('bounded live display', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it('does not write progress to a non-terminal', () => {
    const stream = Object.assign(new EventEmitter(), { isTTY: false, write: jest.fn() });
    const display = createLiveDisplay(stream as never, true);
    display.update(reportResult().samples[1]!);
    jest.advanceTimersByTime(1000);
    display.stop();
    expect(stream.write).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('bounds pending writes and stops its timer under backpressure', () => {
    const original = process.env.TERM;
    process.env.TERM = 'xterm';
    try {
      const stream = Object.assign(new EventEmitter(), {
        isTTY: true,
        columns: 80,
        write: jest.fn(),
      });
      const display = createLiveDisplay(stream as never, true);
      for (let index = 0; index < 100; index++) {
        display.update(reportResult().samples[1]!);
        jest.advanceTimersByTime(200);
      }
      expect(stream.write).toHaveBeenCalledTimes(1);
      display.stop();
      display.stop();
      expect(jest.getTimerCount()).toBe(0);
      expect(stream.listenerCount('error')).toBe(1);
      for (const call of stream.write.mock.calls as unknown as [string, (error?: Error) => void][])
        call[1]();
    } finally {
      if (original === undefined) delete process.env.TERM;
      else process.env.TERM = original;
    }
  });
});

describe('live display pending I/O', () => {
  const settle = () =>
    new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  let originalTerm: string | undefined;
  beforeEach(() => {
    originalTerm = process.env.TERM;
    process.env.TERM = 'xterm';
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
    if (originalTerm === undefined) delete process.env.TERM;
    else process.env.TERM = originalTerm;
  });

  it('guards an asynchronous progress error after stop and releases listeners after close', async () => {
    let finishWrite!: (error?: Error | null) => void;
    const stream = Object.assign(
      new Writable({
        write: (_chunk, _encoding, callback) => {
          finishWrite = callback;
        },
      }),
      { isTTY: true, columns: 80 },
    );
    const display = createLiveDisplay(stream, true);
    display.update(reportResult().samples[1]!);
    jest.advanceTimersByTime(200);
    display.stop();
    expect(stream.listenerCount('error')).toBe(1);
    finishWrite(new Error('terminal closed after stop'));
    await settle();
    expect(stream.destroyed).toBe(true);
    expect(stream.listenerCount('error')).toBe(0);
    expect(stream.listenerCount('close')).toBe(0);
  });

  it('guards the final clear-line write and releases listeners after successful I/O', async () => {
    const callbacks: ((error?: Error | null) => void)[] = [];
    const stream = Object.assign(
      new Writable({
        write: (_chunk, _encoding, callback) => {
          callbacks.push(callback);
        },
      }),
      { isTTY: true, columns: 80 },
    );
    const display = createLiveDisplay(stream, true);
    display.update(reportResult().samples[1]!);
    jest.advanceTimersByTime(200);
    callbacks.shift()!();
    await settle();
    display.stop();
    expect(callbacks).toHaveLength(1);
    expect(stream.listenerCount('error')).toBe(1);
    callbacks.shift()!();
    await settle();
    expect(stream.listenerCount('error')).toBe(0);
    expect(stream.listenerCount('close')).toBe(0);
    stream.destroy();
  });

  it('handles failure of the final clear-line write without an uncaught error', async () => {
    const callbacks: ((error?: Error | null) => void)[] = [];
    const stream = Object.assign(
      new Writable({
        write: (_chunk, _encoding, callback) => {
          callbacks.push(callback);
        },
      }),
      { isTTY: true, columns: 80 },
    );
    const display = createLiveDisplay(stream, true);
    display.update(reportResult().samples[1]!);
    jest.advanceTimersByTime(200);
    callbacks.shift()!();
    await settle();
    display.stop();
    expect(stream.listenerCount('error')).toBe(1);
    callbacks.shift()!(new Error('clear failed'));
    await settle();
    expect(stream.listenerCount('error')).toBe(0);
    expect(stream.listenerCount('close')).toBe(0);
  });
});

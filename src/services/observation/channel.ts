import type { LiveSample } from '@model/live';
import type { Sample } from '@model/sample';

/**
 * One latest-value slot, independent of sampling and command completion.
 * @returns {object} Single-subscriber iterable, latest-value publisher, and close operation.
 */
export const createLiveChannel = () => {
  let latest: LiveSample | undefined;
  let lastDelivered = 0;
  let closed = false;
  let subscribed = false;
  let pending: ((value: IteratorResult<LiveSample>) => void) | undefined;
  const done: IteratorReturnResult<undefined> = { done: true, value: undefined };
  const take = (): IteratorYieldResult<LiveSample> => {
    const value = latest!;
    latest = undefined;
    lastDelivered = value.sequence;
    return { done: false, value };
  };
  const samples: AsyncIterable<LiveSample> = {
    [Symbol.asyncIterator]: () => {
      if (subscribed) throw new Error('Live observations support one subscriber.');
      subscribed = true;
      return {
        next: () => {
          if (latest) return Promise.resolve(take());
          if (closed) return Promise.resolve(done);
          if (pending) return Promise.reject(new Error('Only one pending read is allowed.'));
          return new Promise<IteratorResult<LiveSample>>((resolve) => {
            pending = resolve;
          });
        },
        return: async () => {
          closed = true;
          latest = undefined;
          pending?.(done);
          pending = undefined;
          return done;
        },
      };
    },
  };
  return {
    samples,
    publish: (sample: Sample, sequence: number) => {
      if (closed) return;
      const copy = structuredClone(sample);
      Object.freeze(copy);
      latest = Object.freeze({
        sequence,
        sample: copy,
        skippedSinceLast: sequence - lastDelivered - 1,
      });
      if (pending) {
        const resolve = pending;
        pending = undefined;
        resolve(take());
      }
    },
    close: () => {
      closed = true;
      if (pending) {
        pending(latest ? take() : done);
        pending = undefined;
      }
    },
  };
};

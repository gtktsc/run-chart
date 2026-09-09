import { KILL_GRACE_MS } from '@constants';

import type { InterruptSignal, Scheduler } from './types';
import type { ChildProcess } from 'node:child_process';

/**
 * Only the freshly spawned, detached child's group can be signaled.
 *
 * @param {number} pgid Owned process group identifier.
 * @param {NodeJS.Signals | 0} signal Cancellation or process signal used by this operation.
 * @returns {boolean} Whether the process group accepted the signal.
 */
export const signalOwnedGroup = (pgid: number, signal: NodeJS.Signals | 0): boolean => {
  if (!Number.isSafeInteger(pgid) || pgid <= 1 || pgid === process.pid)
    throw new Error('Unsafe child process group.');
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') throw cause;
    return false;
  }
};

/**
 * Control interruption independently of leader exit, so resistant group members are killed.
 *
 * @param {ChildProcess} child Detached child whose process group is controlled.
 * @param {Scheduler} scheduler Timer operations for sampling and escalation.
 * @param {Function} sendGroup Signal sender restricted to the owned process group.
 * @param {Function} warn Sink for categorized ownership or signaling warnings.
 * @param {Function} [verifyGroup] Optional ownership check before signaling after leader exit.
 * @returns {object} Interruption, escalation, completion, and cleanup controls.
 */
export const createLifecycle = (
  child: ChildProcess,
  scheduler: Scheduler,
  sendGroup: (pgid: number, signal: NodeJS.Signals | 0) => boolean | void,
  warn: (code: string, message: string) => void,
  verifyGroup?: () => Promise<boolean>,
) => {
  const pgid = child.pid;
  let requestedSignal: InterruptSignal | null = null;
  let escalated = false;
  let escalating = false;
  let timer: unknown;
  let resolveStopped: (() => void) | undefined;
  let stopped: Promise<void> = Promise.resolve();
  let disposed = false;
  let revoked = false;
  let initial: Promise<void> = Promise.resolve();

  const finish = () => {
    if (timer !== undefined) scheduler.clear(timer);
    timer = undefined;
    resolveStopped?.();
  };

  const send = (signal: NodeJS.Signals) => {
    if (pgid === undefined || revoked) return false;
    try {
      if (sendGroup(pgid, signal) !== false) return true;
    } catch {
      warn('SIGNAL_FAILED', 'Could not signal the controlled process group.');
    }
    revoked = true;
    finish();
    return false;
  };
  const escalate = async () => {
    if (disposed || escalating) return;
    escalating = true;
    if (timer !== undefined) scheduler.clear(timer);
    timer = undefined;
    try {
      await initial;
      if (revoked) return;
      if (verifyGroup && !(await verifyGroup())) return;
      escalated = send('SIGKILL');
    } catch {
      warn(
        'GROUP_UNVERIFIED',
        'Could not verify the original process group for escalation; some group members may still be running.',
      );
    } finally {
      revoked = true;
      finish();
    }
  };
  const interrupt = (signal: InterruptSignal) => {
    if (disposed) return;
    if (requestedSignal !== null) {
      void escalate();
      return;
    }
    requestedSignal = signal;
    stopped = new Promise<void>((resolve) => {
      resolveStopped = resolve;
    });
    timer = scheduler.set(() => {
      void escalate();
    }, KILL_GRACE_MS);
    const begin = async () => {
      try {
        if (verifyGroup && !(await verifyGroup())) {
          revoked = true;
          finish();
          return;
        }
        if (!escalating) send(signal);
      } catch {
        revoked = true;
        warn(
          'GROUP_UNVERIFIED',
          'Could not verify the original process group for interruption; some group members may still be running.',
        );
        finish();
      }
    };
    initial = begin();
  };
  return {
    interrupt,
    waitForStop: () => stopped,
    termination: () => ({ interrupted: requestedSignal !== null, requestedSignal, escalated }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) scheduler.clear(timer);
      resolveStopped?.();
    },
  };
};

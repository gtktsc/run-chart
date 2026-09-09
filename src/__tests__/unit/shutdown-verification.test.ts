import { EventEmitter } from 'node:events';

import { runCommandWithDependencies } from '@services/command/run';
import type { InterruptSignal } from '@services/command/types';
import type { ProcessReading, ProcessSnapshot } from '@services/sampling/types';

import type { ChildProcess } from 'node:child_process';

const rootPid = 100001;
const memberPid = 100002;
const reading = (pid: number, options: Partial<ProcessReading> = {}): ProcessReading => ({
  pid,
  ppid: pid === rootPid ? process.pid : rootPid,
  pgid: rootPid,
  startId: `${pid}:original`,
  cpuTimeMs: 0,
  rssBytes: 100,
  state: 'S',
  ...options,
});
const initial: ProcessSnapshot = { processes: [reading(rootPid), reading(memberPid)], issues: [] };
const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

const interruptThenVerify = async (
  verification: ProcessSnapshot,
  observations: ProcessSnapshot[] = [],
) => {
  const snapshots = [initial, ...observations, verification];
  const timers = new Map<object, { callback: () => void; delayMs: number }>();
  const child = Object.assign(new EventEmitter(), {
    pid: rootPid,
    exitCode: null,
    signalCode: null,
  }) as ChildProcess;
  const signals: (NodeJS.Signals | 0)[] = [];
  let interrupt!: (signal: InterruptSignal) => void;
  let clock = 0;
  let next = 0;
  const running = runCommandWithDependencies(
    { program: 'injected-workload', args: [] },
    { intervalMs: 100 },
    {
      backend: {
        name: 'linux-proc',
        preflight: async () => {},
        snapshot: async () => snapshots[next++]!,
        dispose: async () => {},
      },
      spawn: () => {
        queueMicrotask(() => child.emit('spawn'));
        return child;
      },
      now: () => clock,
      scheduler: {
        set: (callback, delayMs) => {
          const key = {};
          timers.set(key, { callback, delayMs });
          return key;
        },
        clear: (key) => timers.delete(key as object),
      },
      signalGroup: (_pid, signal) => {
        signals.push(signal);
        return true;
      },
      subscribeInterrupt: (listener) => {
        interrupt = listener;
        return () => {};
      },
    },
  );
  const fire = async (delayMs: number) => {
    const entry = [...timers].find(([, timer]) => timer.delayMs === delayMs);
    expect(entry).toBeDefined();
    timers.delete(entry![0]);
    clock += delayMs;
    entry![1].callback();
    await settle();
  };
  await settle();
  for (let index = 0; index < observations.length; index += 1) await fire(100);
  interrupt('SIGINT');
  await settle();
  Object.assign(child, { exitCode: 0 });
  child.emit('exit', 0, null);
  await settle();
  await fire(2000);
  const result = await running;
  expect(next).toBe(snapshots.length);
  expect(timers.size).toBe(0);
  return { signals, result };
};

describe('shutdown group verification', () => {
  it.each(['read', 'permission', 'parse'] as const)(
    'reports a known survivor hidden by a %s failure during escalation',
    async (kind) => {
      const { signals, result } = await interruptThenVerify({
        processes: [],
        issues: [{ pid: memberPid, kind }],
      });
      expect(signals).toEqual(['SIGINT']);
      expect(result.termination.escalated).toBe(false);
      expect(result.measurement.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'GROUP_UNVERIFIED',
            message: expect.stringContaining('some group members may still be running'),
          }),
        ]),
      );
    },
  );

  it.each([memberPid, null])(
    'preserves group uncertainty across repeated read gaps for %s',
    async (pid) => {
      const { signals, result } = await interruptThenVerify(
        { processes: [], issues: [{ pid: memberPid, kind: 'read' }] },
        Array.from({ length: 2 }, () => ({
          processes: [reading(rootPid)],
          issues: [{ pid, kind: 'read' as const }],
        })),
      );
      expect(signals).toEqual(['SIGINT']);
      expect(result.measurement.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'GROUP_UNVERIFIED' })]),
      );
    },
  );

  it('suppresses escalation when root is unreadable and no original member anchors the group', async () => {
    const { signals, result } = await interruptThenVerify({
      processes: [reading(100003, { startId: 'unmatched' })],
      issues: [{ pid: rootPid, kind: 'permission' }],
    });
    expect(signals).toEqual(['SIGINT']);
    expect(result.termination.escalated).toBe(false);
    expect(result.measurement.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'GROUP_UNVERIFIED' })]),
    );
  });

  it('reports global snapshot uncertainty without signaling an unanchored group', async () => {
    const { signals, result } = await interruptThenVerify({
      processes: [],
      issues: [{ pid: null, kind: 'parse' }],
    });
    expect(signals).toEqual(['SIGINT']);
    expect(result.measurement.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'GROUP_UNVERIFIED' })]),
    );
  });

  it.each(['root-unreadable', 'metric-unreadable', 'unrelated-unreadable'] as const)(
    'permits an original readable group anchor with %s',
    async (issue) => {
      const { signals, result } = await interruptThenVerify({
        processes: [reading(memberPid, { cpuTimeMs: null })],
        issues: [
          {
            pid:
              issue === 'root-unreadable'
                ? rootPid
                : issue === 'metric-unreadable'
                  ? memberPid
                  : 99999,
            kind: 'parse',
          },
        ],
      });
      expect(signals).toEqual(['SIGINT', 'SIGKILL']);
      expect(result.termination.escalated).toBe(true);
      expect(result.measurement.diagnostics.some(({ code }) => code === 'GROUP_UNVERIFIED')).toBe(
        false,
      );
    },
  );

  it.each(['absent', 'escaped', 'zombie', 'replaced'] as const)(
    'drops a confirmed %s group member before later unrelated read failures',
    async (state) => {
      const processes =
        state === 'absent'
          ? []
          : [
              reading(memberPid, {
                pgid: state === 'escaped' || state === 'replaced' ? 200000 : rootPid,
                state: state === 'zombie' ? 'Z' : 'S',
                startId: state === 'replaced' ? 'replacement' : `${memberPid}:original`,
              }),
            ];
      const { signals, result } = await interruptThenVerify(
        { processes: [], issues: [{ pid: memberPid, kind: 'read' }] },
        [{ processes: [reading(rootPid), ...processes], issues: [] }],
      );
      expect(signals).toEqual(['SIGINT']);
      expect(result.measurement.diagnostics.some(({ code }) => code === 'GROUP_UNVERIFIED')).toBe(
        false,
      );
    },
  );

  it('ignores unrelated read failures when original group is absent', async () => {
    const { signals, result } = await interruptThenVerify({
      processes: [],
      issues: [{ pid: 99999, kind: 'permission' }],
    });
    expect(signals).toEqual(['SIGINT']);
    expect(result.measurement.diagnostics.some(({ code }) => code === 'GROUP_UNVERIFIED')).toBe(
      false,
    );
  });

  it('suppresses a readable replacement leader without calling it an unreadable group', async () => {
    const { signals, result } = await interruptThenVerify({
      processes: [reading(rootPid, { startId: 'replacement' }), reading(100003)],
      issues: [{ pid: null, kind: 'parse' }],
    });
    expect(signals).toEqual(['SIGINT']);
    expect(result.measurement.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'GROUP_IDENTITY_CHANGED' })]),
    );
    expect(result.measurement.diagnostics.some(({ code }) => code === 'GROUP_UNVERIFIED')).toBe(
      false,
    );
  });
});

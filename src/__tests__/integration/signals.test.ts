import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunResult } from '@model';

import {
  cleanupPids,
  commandArgs,
  isAlive,
  runCli,
  startCli,
  waitForOutput,
  waitUntil,
} from './helpers';

jest.setTimeout(20000);

describe('POSIX group lifecycle', () => {
  it('returns 128 plus the natural terminating signal', async () => {
    const result = await runCli(commandArgs('natural-signal'));
    expect(result.code).toBe(143);
  });

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'forwards %s and records requested versus actual termination',
    async (signal) => {
      const directory = await mkdtemp(join(tmpdir(), 'run-chart-signal-'));
      const output = join(directory, 'result.json');
      const running = startCli(['--output', output, ...commandArgs('signal')]);
      let pid: number | undefined;
      try {
        await waitForOutput(running, /ready \d+/, 'signal fixture readiness');
        pid = Number(/ready (\d+)/.exec(running.stdout())?.[1]);
        expect(running.child.kill(signal)).toBe(true);
        const result = await running.done;
        expect(result.code).toBe(signal === 'SIGINT' ? 130 : 143);
        const saved = JSON.parse(await readFile(output, 'utf8')) as RunResult;
        expect(saved.termination.interrupted).toBe(true);
        expect(saved.termination.requestedSignal).toBe(signal);
        expect(saved.termination.exitCode).toBe(0);
        expect(saved.termination.escalated).toBe(false);
        await waitUntil(async () => !(await isAlive(pid!)), 'child shutdown');
      } finally {
        running.child.kill('SIGKILL');
        if (pid) await cleanupPids([pid]);
        await running.done.catch(() => {});
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it.each([false, true])(
    'stops resistant descendants after leader exits; repeated interrupt=%s',
    async (repeat) => {
      const directory = await mkdtemp(join(tmpdir(), 'run-chart-escalation-'));
      const output = join(directory, 'result.json');
      const running = startCli(['--output', output, ...commandArgs('leader')]);
      const pids: number[] = [];
      try {
        await waitForOutput(running, /ready \d+ \d+/, 'leader and descendant readiness');
        const match = /ready (\d+) (\d+)/.exec(running.stdout());
        pids.push(Number(match?.[1]), Number(match?.[2]));
        running.child.kill('SIGINT');
        if (repeat) {
          await waitUntil(
            async () => !(await isAlive(pids[0]!)),
            'leader exit before repeated interrupt',
          );
          running.child.kill('SIGINT');
        }
        const result = await running.done;
        expect(result.code).toBe(130);
        const saved = JSON.parse(await readFile(output, 'utf8')) as RunResult;
        expect(saved.termination.requestedSignal).toBe('SIGINT');
        expect(saved.termination.interrupted).toBe(true);
        expect(saved.termination.escalated).toBe(true);
        await waitUntil(async () => !(await isAlive(pids[1]!)), 'resistant descendant shutdown');
      } finally {
        running.child.kill('SIGKILL');
        await cleanupPids(pids);
        await running.done.catch(() => {});
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it('ends at natural leader exit, warns and leaves surviving descendants alive', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-orphan-'));
    const output = join(directory, 'result.json');
    const running = startCli([
      '--interval',
      '100',
      '--output',
      output,
      ...commandArgs('natural-orphan'),
    ]);
    let pid: number | undefined;
    try {
      await waitForOutput(running, /orphan \d+/, 'descendant PID');
      pid = Number(/orphan (\d+)/.exec(running.stdout())?.[1]);
      const result = await running.done;
      expect(result.code).toBe(0);
      expect(await isAlive(pid)).toBe(true);
      const saved = JSON.parse(await readFile(output, 'utf8')) as RunResult;
      expect(
        saved.measurement.diagnostics.some((entry) =>
          /(?:child|descendant|surviv)/i.test(entry.message),
        ),
      ).toBe(true);
    } finally {
      running.child.kill('SIGKILL');
      if (pid) await cleanupPids([pid]);
      await running.done.catch(() => {});
      await rm(directory, { recursive: true, force: true });
    }
  });
});

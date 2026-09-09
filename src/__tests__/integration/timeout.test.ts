import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseResult } from '@run-chart';

import { cleanupPids, commandArgs, isAlive, startCli, waitForOutput, waitUntil } from './helpers';

describe('native timeout cleanup', () => {
  it('returns 124 and stops a resistant descendant after its leader exits', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-timeout-'));
    const file = join(directory, 'result.json');
    const running = startCli([
      'run',
      '--timeout',
      '1000',
      '--output',
      file,
      ...commandArgs('leader'),
    ]);
    const pids: number[] = [];
    try {
      await waitForOutput(running, /ready \d+ \d+/, 'leader and descendant readiness');
      const match = /ready (\d+) (\d+)/.exec(running.stdout());
      pids.push(Number(match?.[1]), Number(match?.[2]));
      const result = await running.done;
      expect(result.code).toBe(124);
      const saved = parseResult(await readFile(file, 'utf8'));
      expect(saved.termination).toMatchObject({
        timedOut: true,
        interrupted: true,
        requestedSignal: 'SIGTERM',
        exitCode: 0,
        escalated: true,
      });
      await waitUntil(async () => !(await isAlive(pids[1]!)), 'descendant cleanup');
      expect(saved.durationMs).toBeLessThan(2500);
    } finally {
      if (running.child.exitCode === null && running.child.signalCode === null)
        running.child.kill('SIGKILL');
      await cleanupPids(pids);
      await running.done;
      await rm(directory, { recursive: true, force: true });
    }
  });
});

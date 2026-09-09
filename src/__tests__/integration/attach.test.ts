import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseObservationResult } from '@services/serialization/observation';

import { isAlive, runCli, startCli, waitUntil } from './helpers';

describe('non-owning attach CLI', () => {
  let directory: string;
  let target: ChildProcess;
  let terminalPreload: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-attach-'));
    terminalPreload = join(directory, 'terminal-preload.cjs');
    // Exercise the actual CLI live callback over captured pipes, on either native backend.
    await writeFile(
      terminalPreload,
      "process.stderr.isTTY = true; process.stderr.columns = 200; process.env.TERM = 'xterm';\n",
    );
    target = spawn(
      process.execPath,
      ['-e', 'console.log("ready");setInterval(()=>{},100);setTimeout(()=>process.exit(),15000)'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    await new Promise<void>((resolve, reject) => {
      target.stdout!.once('data', () => resolve());
      target.once('error', reject);
    });
  });
  const startObservedCli = () =>
    startCli(
      [
        'attach',
        '--pid',
        String(target.pid),
        '--duration',
        '8000',
        '--interval',
        '100',
        '--output',
        join(directory, 'stopped.json'),
        '--summary',
        '--live',
      ],
      '',
      ['--require', terminalPreload],
    );
  const waitForFirstSnapshot = (running: ReturnType<typeof startCli>) =>
    waitUntil(() => {
      // Live status exists only after collection accepted a snapshot with a target identity.
      if (/\| CPU .* \| RSS .* \| [1-9]\d* processes \|/.test(running.stderr())) return true;
      if (running.child.exitCode !== null || running.child.signalCode !== null)
        throw new Error(`Attach exited before its first snapshot: ${running.stderr()}`);
      return false;
    }, 'attach target snapshot');
  afterEach(async () => {
    if (target.exitCode === null && target.signalCode === null) {
      const ended = new Promise((resolve) => {
        target.once('exit', resolve);
      });
      target.kill('SIGKILL');
      await ended;
    }
    await rm(directory, { recursive: true, force: true });
  });
  it('saves, replays and compares observation windows without stopping their target', async () => {
    const file = join(directory, 'observed.json');
    const observed = await runCli([
      'attach',
      '--pid',
      String(target.pid),
      '--duration',
      '500',
      '--interval',
      '100',
      '--output',
      file,
      '--summary',
    ]);
    expect(observed.code).toBe(0);
    expect(await isAlive(target.pid!)).toBe(true);
    const data = JSON.parse(await readFile(file, 'utf8'));
    expect(data.kind).toBe('observation');
    expect(data.observation.reason).toBe('duration-elapsed');
    expect(data).not.toHaveProperty('termination');
    const shown = await runCli(['show', file, '--summary']);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain('Target exit status is not recorded');
    expect((await runCli(['show', file, '--format', 'csv'])).stdout).toContain('elapsed_ms');
    const comparison = await runCli(['compare', file, file, '--format', 'json']);
    expect(comparison.code).toBe(0);
    expect(JSON.parse(comparison.stdout).baseline).not.toHaveProperty('termination');
  });
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'stops observing on %s while leaving target alive',
    async (signal) => {
      const running = startObservedCli();
      try {
        await waitForFirstSnapshot(running);
        expect(running.child.kill(signal)).toBe(true);
        const result = await running.done;
        expect(result.code).toBe(signal === 'SIGINT' ? 130 : 143);
        expect(result.stderr).toContain('requested-stop');
        const saved = parseObservationResult(
          await readFile(join(directory, 'stopped.json'), 'utf8'),
        );
        expect(saved.observation.reason).toBe('requested-stop');
        expect(saved.history.collected).toBeGreaterThan(0);
        expect(saved.target.processId).not.toBeNull();
        expect(saved).not.toHaveProperty('termination');
        expect(await isAlive(target.pid!)).toBe(true);
      } finally {
        if (running.child.exitCode === null && running.child.signalCode === null)
          running.child.kill('SIGKILL');
        await running.done.catch(() => {});
      }
    },
  );
  it('records a disappeared target without fabricating its exit status', async () => {
    const running = startObservedCli();
    try {
      await waitForFirstSnapshot(running);
      target.kill('SIGTERM');
      await waitUntil(async () => !(await isAlive(target.pid!)), 'target exit');
      const result = await running.done;
      expect(result.code).toBe(0);
      expect(result.stderr).toContain('target-exited');
      expect(result.stderr).not.toContain('exit 0');
      const saved = parseObservationResult(await readFile(join(directory, 'stopped.json'), 'utf8'));
      expect(saved.observation.reason).toBe('target-exited');
      expect(saved.history.collected).toBeGreaterThan(0);
      expect(saved.target.processId).not.toBeNull();
      expect(saved).not.toHaveProperty('termination');
    } finally {
      if (running.child.exitCode === null && running.child.signalCode === null)
        running.child.kill('SIGKILL');
      await running.done.catch(() => {});
    }
  });
});

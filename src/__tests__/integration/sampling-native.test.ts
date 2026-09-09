import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { createBackend } from '@services/sampling/backends';
import { createHelperCommands } from '@services/sampling/backends/helpers';

it('reads native process identity, cumulative CPU, and RSS from a live target', async () => {
  const backend = createBackend();
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const allocation = Buffer.alloc(16 * 1024 * 1024, 1);
    process.send('ready');
    setInterval(() => {
      let sum = 0;
      for (let index = 0; index < 200000; index++) sum += Math.sqrt(index);
      if (allocation[0] !== 1 || sum < 1) throw new Error('fixture failed');
    }, 5);
  `,
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
  );
  const exited = once(child, 'exit');
  try {
    await once(child, 'message');
    await backend.preflight();
    const first = await backend.snapshot();
    await delay(150);
    const second = await backend.snapshot();
    const before = first.processes.find(({ pid }) => pid === child.pid);
    const after = second.processes.find(({ pid }) => pid === child.pid);
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    expect(after?.startId).toBe(before?.startId);
    expect(after?.ppid).toBe(process.pid);
    expect(after?.cpuTimeMs).not.toBeNull();
    expect(after?.cpuTimeMs).toBeGreaterThanOrEqual(before?.cpuTimeMs ?? 0);
    expect(after?.cpuUserTimeMs).not.toBeNull();
    expect(after?.cpuSystemTimeMs).not.toBeNull();
    expect(after?.cpuUserTimeMs).toBeGreaterThanOrEqual(before?.cpuUserTimeMs ?? 0);
    expect(after?.cpuSystemTimeMs).toBeGreaterThanOrEqual(before?.cpuSystemTimeMs ?? 0);
    expect(after?.rssBytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(second.processes.some(({ pid }) => pid === process.pid)).toBe(false);
    expect(second.issues.some(({ pid }) => pid === child.pid)).toBe(false);
  } finally {
    child.kill('SIGKILL');
    await exited;
    await backend.dispose();
  }
});

it('cancels an initialized TERM-resistant helper and leaves no process alive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'run-chart-helper-'));
  const readyPath = join(directory, 'ready');
  const helpers = createHelperCommands(5000);
  const controller = new AbortController();
  const running = helpers.run(
    process.execPath,
    [
      '-e',
      `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.argv[1], String(process.pid), { mode: 0o600 });
    setInterval(() => {}, 1000);
  `,
      readyPath,
    ],
    controller.signal,
  );
  const outcome = running.catch((error: unknown) => error);
  try {
    let pid: number | undefined;
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline && pid === undefined) {
      try {
        pid = Number(await readFile(readyPath, 'utf8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await delay(10);
      }
    }
    expect(pid).toBeDefined();
    controller.abort();
    expect(await outcome).toMatchObject({ name: 'AbortError' });
    expect(() => process.kill(pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  } finally {
    controller.abort();
    await outcome;
    await helpers.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

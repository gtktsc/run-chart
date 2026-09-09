import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { cleanupPids, fixturePath } from './helpers';

const execute = promisify(execFile);
const importApi = `import { runCommand } from ${JSON.stringify(pathToFileURL(resolve('dist/index.js')).href)};`;

const evaluate = async (source: string) => {
  return execute(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
};

describe('compiled public API', () => {
  it('returns nonzero exits, honors cwd/env, retains input, and emits no report', async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'run-chart-api-')));
    try {
      const result = await evaluate(`
        import assert from 'node:assert/strict';
        import { getEventListeners } from 'node:events';
        ${importApi}
        const controller = new AbortController();
        const before = ['SIGINT', 'SIGTERM'].map((signal) => process.listenerCount(signal));
        const command = Object.freeze({
          program: process.execPath,
          args: Object.freeze(['-e', 'process.stdout.write("child-log"); process.stderr.write("child-error"); process.exitCode = process.cwd() === process.env.EXPECT_CWD && process.env.API_TEST_VALUE === "private-env" ? 7 : 9']),
          cwd: ${JSON.stringify(directory)},
          env: Object.freeze({ EXPECT_CWD: ${JSON.stringify(directory)}, API_TEST_VALUE: 'private-env' }),
        });
        const options = Object.freeze({ signal: controller.signal, stdio: 'quiet' });
        const original = JSON.stringify(command);
        const result = await runCommand(command, options);
        assert.equal(result.termination.exitCode, 7);
        assert.equal(result.termination.interrupted, false);
        assert.equal(JSON.stringify(command), original);
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
        assert.deepEqual(['SIGINT', 'SIGTERM'].map((signal) => process.listenerCount(signal)), before);
        assert.ok(!JSON.stringify(result).includes('private-env'));
        assert.ok(!JSON.stringify(result).includes(${JSON.stringify(directory)}));
      `);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects an already aborted request without spawning or adding listeners', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-aborted-api-'));
    const marker = join(directory, 'must-not-exist');
    try {
      const result = await evaluate(`
        import assert from 'node:assert/strict';
        import { getEventListeners } from 'node:events';
        ${importApi}
        const controller = new AbortController();
        controller.abort('SIGINT');
        await assert.rejects(runCommand({ program: process.execPath, args: [${JSON.stringify(fixturePath)}, 'touch', ${JSON.stringify(marker)}] }, { signal: controller.signal }), { code: 'ERR_RUN_CHART_ABORTED' });
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      `);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('aborts a real run without global signal listeners and removes its AbortSignal listener', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-api-interrupt-'));
    const ready = join(directory, 'ready');
    try {
      const result = await evaluate(`
        import assert from 'node:assert/strict';
        import { access } from 'node:fs/promises';
        import { getEventListeners } from 'node:events';
        ${importApi}
        const controller = new AbortController();
        const before = ['SIGINT', 'SIGTERM'].map((signal) => process.listenerCount(signal));
        const pending = runCommand({ program: process.execPath, args: [${JSON.stringify(fixturePath)}, 'api-signal', ${JSON.stringify(ready)}] }, { signal: controller.signal, stdio: 'quiet', intervalMs: 100 });
        pending.catch(() => {});
        try {
          const deadline = performance.now() + 4000;
          while (true) {
            try { await access(${JSON.stringify(ready)}); break; } catch (error) { if (error.code !== 'ENOENT') throw error; }
            assert.ok(performance.now() < deadline, 'Fixture readiness timed out');
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          assert.deepEqual(['SIGINT', 'SIGTERM'].map((signal) => process.listenerCount(signal)), before);
          controller.abort('SIGINT');
          const result = await pending;
          assert.equal(result.termination.interrupted, true);
          assert.equal(result.termination.requestedSignal, 'SIGINT');
          assert.equal(result.termination.exitCode, 0);
          assert.equal(result.termination.escalated, false);
          assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
          assert.deepEqual(['SIGINT', 'SIGTERM'].map((signal) => process.listenerCount(signal)), before);
        } finally {
          controller.abort();
          await pending.catch(() => {});
        }
      `);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
    } finally {
      const pid = await readFile(ready, 'utf8')
        .then(Number)
        .catch(() => undefined);
      if (pid) await cleanupPids([pid]);
      await rm(directory, { recursive: true, force: true });
    }
  }, 15000);
});

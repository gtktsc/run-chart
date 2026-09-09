import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const apiUrl = pathToFileURL(resolve('dist/index.js')).href;
const setup = `
  import assert from 'node:assert/strict';
  import { spawn } from 'node:child_process';
  import { once, getEventListeners } from 'node:events';
  import { observeProcess, parseObservationResult, serializeObservationResult } from ${JSON.stringify(apiUrl)};
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const exited = once(child, 'exit');
  await once(child, 'spawn');
  const alive = () => { assert.equal(child.exitCode, null); assert.equal(child.signalCode, null); process.kill(child.pid, 0); };
`;

describe('compiled non-owning observation API', () => {
  it('leaves the target alive after a completed observation and round-trips its artifact', async () => {
    const output = await execute(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `${setup}
      try {
        const result = await observeProcess({ pid: child.pid, durationMs: 450 }, { intervalMs: 100, topProcesses: 2 }).result;
        assert.equal(result.kind, 'observation');
        assert.equal(result.observation.reason, 'duration-elapsed');
        assert.equal(result.observation.requestedDurationMs, 450);
        assert.ok(result.history.collected > 0);
        assert.ok(result.summary.maxObservedRssBytes > 0);
        assert.equal(Object.hasOwn(result, 'termination'), false);
        assert.deepEqual(parseObservationResult(serializeObservationResult(result)), result);
        alive();
      } finally { child.kill('SIGTERM'); await exited; }
    `,
      ],
      { timeout: 10000, maxBuffer: 1024 * 1024 },
    );
    expect(output.stdout).toBe('');
    expect(output.stderr).toBe('');
  });

  it('detaches a live subscriber and cancels collection without forwarding SIGTERM to its target', async () => {
    const output = await execute(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `${setup}
      const controller = new AbortController();
      const before = ['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal));
      try {
        const observing = observeProcess({ pid: child.pid, durationMs: 5000 }, { intervalMs: 100, signal: controller.signal });
        const iterator = observing.samples[Symbol.asyncIterator]();
        assert.equal((await iterator.next()).done, false);
        await iterator.return();
        let finished = false;
        observing.result.then(() => { finished = true; });
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(finished, false);
        controller.abort('SIGTERM');
        const result = await observing.result;
        assert.equal(result.observation.reason, 'requested-stop');
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
        assert.deepEqual(['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal)), before);
        alive();
      } finally { controller.abort(); child.kill('SIGTERM'); await exited; }
    `,
      ],
      { timeout: 10000, maxBuffer: 1024 * 1024 },
    );
    expect(output.stdout).toBe('');
    expect(output.stderr).toBe('');
  });
});

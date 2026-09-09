import { execFile, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Built CLI entry used by native integration tests.
 */
export const cliPath = resolve('dist/cli.js');
/** Controlled workload fixture used by native integration tests.
 */
export const fixturePath = resolve('src/__tests__/fixtures/child.mjs');

/** Start the built CLI with bounded execution and captured output.
 * @param {readonly string[]} args - Literal arguments passed to the child process.
 * @param {string} [input] - Text written to child standard input.
 * @param {readonly string[]} [nodeArgs] - Flags passed to the Node executable.
 * @returns {object} Child handle, completion promise, and captured output readers.
 */
export const startCli = (args: readonly string[], input = '', nodeArgs: readonly string[] = []) => {
  const child = spawn(process.execPath, [...nodeArgs, cliPath, ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  const done = new Promise<{
    code: number | null;
    signal: string | null;
    stdout: string;
    stderr: string;
  }>((resolveDone, reject) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`CLI exceeded 12 seconds. stdout=${stdout} stderr=${stderr}`));
    }, 12000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timeout);
      resolveDone({ code, signal, stdout, stderr });
    });
  });
  return { child, done, stdout: () => stdout, stderr: () => stderr };
};

/** Run the built CLI and clean up any surviving child.
 * @param {readonly string[]} args - Literal arguments passed to the child process.
 * @param {string} [input] - Text written to child standard input.
 * @returns {Promise<object>} Child exit status, signal, and captured output.
 */
export const runCli = async (args: readonly string[], input = '') => {
  const running = startCli(args, input);
  try {
    return await running.done;
  } finally {
    if (running.child.exitCode === null && running.child.signalCode === null)
      running.child.kill('SIGKILL');
  }
};

/** Build literal child arguments for a controlled workload.
 * @param {string} mode - Controlled workload mode.
 * @param {string[]} args - Literal arguments passed to the child process.
 * @returns {string[]} Literal separator and child executable arguments.
 */
export const commandArgs = (mode: string, ...args: string[]): string[] => {
  return ['--', process.execPath, fixturePath, mode, ...args];
};

/** Poll a readiness condition until it succeeds or reaches its deadline.
 * @param {() => boolean | Promise<boolean>} condition - Readiness predicate evaluated until it succeeds.
 * @param {string} description - Readiness condition included in timeout errors.
 * @param {number} [timeoutMs] - Maximum polling duration in milliseconds.
 * @returns {Promise<void>} Completion when the condition succeeds.
 */
export const waitUntil = async (
  condition: () => boolean | Promise<boolean>,
  description: string,
  timeoutMs = 8000,
) => {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
    await new Promise((resolveWait) => {
      setTimeout(resolveWait, 25);
    });
  }
};

/** Wait for fixture readiness while rejecting an early CLI exit.
 * @param {ReturnType<typeof startCli>} running - CLI child and captured output readers.
 * @param {RegExp} pattern - Expected readiness marker in child output.
 * @param {string} description - Readiness condition included in timeout errors.
 * @returns {Promise<void>} Completion after the readiness marker appears.
 */
export const waitForOutput = async (
  running: ReturnType<typeof startCli>,
  pattern: RegExp,
  description: string,
) => {
  await waitUntil(() => {
    if (pattern.test(running.stdout())) return true;
    if (running.child.exitCode !== null || running.child.signalCode !== null) {
      throw new Error(`CLI exited before ${description}: ${running.stderr()}`);
    }
    return false;
  }, description);
};

/** Check native process visibility while excluding zombie processes.
 * @param {number} pid - Process identifier to inspect.
 * @returns {Promise<boolean>} Whether the process is visible and not a zombie.
 */
export const isAlive = async (pid: number): Promise<boolean> => {
  try {
    const { stdout } = await execFileAsync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], {
      timeout: 1000,
    });
    return stdout.trim().length > 0 && !stdout.trim().startsWith('Z');
  } catch (error) {
    if ((error as { code?: number }).code === 1) return false;
    throw error;
  }
};

/** Stop owned fixture processes and wait for their disappearance.
 * @param {readonly number[]} pids - Owned fixture process identifiers to stop.
 * @returns {Promise<void>} Completion after all owned fixtures disappear.
 */
export const cleanupPids = async (pids: readonly number[]) => {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  await Promise.all(
    pids.map((pid) => waitUntil(async () => !(await isAlive(pid)), `fixture ${pid} to stop`)),
  );
};

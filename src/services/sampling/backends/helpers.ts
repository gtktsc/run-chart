import { type ChildProcess, execFile } from 'node:child_process';

/**
 * Create the cancellation error shared by sampling backends.
 * @returns {Error} Named AbortError for canceled process sampling.
 */
export const samplingAbortError = (): Error => {
  const error = new Error('Process sampling canceled.');
  error.name = 'AbortError';
  return error;
};

/**
 * Helpers own no user stdio. Cancellation completes only when the helper closes.
 *
 * @param {number} [timeoutMs] Maximum helper runtime before forced termination, in milliseconds.
 * @returns {object} Bounded helper execution and close-aware disposal operations.
 */
export const createHelperCommands = (
  timeoutMs = 2000,
): {
  run: (
    program: string,
    args: readonly string[],
    signal?: AbortSignal,
  ) => Promise<{ stdout: string; pid: number | undefined }>;
  dispose: () => Promise<void>;
} => {
  const active = new Map<ChildProcess, Promise<void>>();
  let disposed = false;

  return {
    run: (program, args, signal) => {
      if (disposed) return Promise.reject(new Error('Process helpers already disposed.'));
      if (signal?.aborted) return Promise.reject(samplingAbortError());
      return new Promise((resolve, reject) => {
        let output = '';
        let failure: Error | null = null;
        const child = execFile(
          program,
          [...args],
          {
            encoding: 'utf8',
            shell: false,
            env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
            maxBuffer: 32 * 1024 * 1024,
            killSignal: 'SIGKILL',
          },
          (error, stdout) => {
            output = stdout;
            failure ??= error;
          },
        );
        let closed!: () => void;
        active.set(
          child,
          new Promise<void>((done) => {
            closed = done;
          }),
        );
        const stop = (error: Error): void => {
          failure ??= error;
          child.kill('SIGKILL');
        };
        // Node 22.17 execFile does not forward killSignal for its AbortSignal path.
        // https://github.com/nodejs/node/blob/v22.17.0/lib/child_process.js#L325
        const abort = (): void => stop(samplingAbortError());
        const timeout = setTimeout(() => stop(new Error('Process helper timed out.')), timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        child.on('error', (error) => {
          failure ??= error;
        });
        child.once('close', () => {
          clearTimeout(timeout);
          signal?.removeEventListener('abort', abort);
          active.delete(child);
          closed();
          if (failure) reject(failure);
          else resolve({ stdout: output, pid: child.pid });
        });
        if (signal?.aborted) abort();
      });
    },
    dispose: async () => {
      disposed = true;
      const pending = [...active.values()];
      for (const child of active.keys()) child.kill('SIGKILL');
      await Promise.all(pending);
    },
  };
};

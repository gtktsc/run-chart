import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, type FileHandle, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { cleanupPids, cliPath, waitUntil } from './helpers';

describe('post-run backpressure', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'publishes JSON and allows %s while report is blocked',
    async (signal) => {
      const directory = await mkdtemp(join(tmpdir(), 'run-chart-post-run-'));
      const output = join(directory, 'result.json');
      const fifo = join(directory, 'stderr');
      let reader: FileHandle | undefined;
      let writer: FileHandle | undefined;
      try {
        await promisify(execFile)('/usr/bin/mkfifo', [fifo], { timeout: 2000 });
        // A held reader keeps the FIFO open without Node stream prefetch draining it.
        reader = await open(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
        writer = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
        const code = `
          const { writeSync } = require('node:fs');
          process.stderr.write('');
          process.stdout.write('READY:' + process.pid + '\\n', () => {
            for (const size of [4096, 1]) {
              const buffer = Buffer.alloc(size, 120);
              let blocked = false;
              for (let writes = 0; writes < 65536; writes++) {
                try { writeSync(2, buffer); }
                catch (error) {
                  if (error.code !== 'EAGAIN') throw error;
                  blocked = true;
                  break;
                }
              }
              if (!blocked) throw new Error('Fixture stderr did not reach backpressure');
            }
            process.exit(0);
          });
        `;
        const child = spawn(
          process.execPath,
          [cliPath, '--output', output, '--', process.execPath, '-e', code],
          { stdio: ['ignore', 'pipe', writer.fd], env: { ...process.env, NO_COLOR: '1' } },
        );
        let stdout = '';
        let failure: Error | undefined;
        let workloadPid: number | undefined;
        child.stdout!.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
        child.once('error', (error) => (failure = error));
        const closed = new Promise<void>((resolve) => {
          child.once('close', () => resolve());
        });
        try {
          await waitUntil(
            () => {
              if (failure) throw failure;
              const match = stdout.match(/READY:(\d+)/);
              if (match) workloadPid = Number(match[1]);
              return workloadPid !== undefined;
            },
            'workload readiness',
            4000,
          );
          await waitUntil(
            async () => {
              try {
                await access(output);
                return true;
              } catch {
                return false;
              }
            },
            'artifact publication before report drain',
            3000,
          );
          expect(child.exitCode).toBeNull();
          child.kill(signal);
          await waitUntil(
            () => child.exitCode !== null || child.signalCode !== null,
            'interruption without draining report',
            2000,
          );
          expect(child.signalCode).toBe(signal);
        } finally {
          try {
            if (workloadPid !== undefined) await cleanupPids([workloadPid]);
          } finally {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
            await closed;
          }
        }
      } finally {
        try {
          await Promise.all([writer?.close(), reader?.close()]);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      }
    },
    20000,
  );
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cliPath, waitUntil } from './helpers';

describe('native timeline disk failure', () => {
  it.each([0, 7])('warns before workload completion and preserves exit %s', async (exitCode) => {
    const directory = await mkdtemp(join(tmpdir(), 'run-chart-timeline-fault-'));
    const timeline = join(directory, 'history.ndjson');
    const output = join(directory, 'run.json');
    const preload = join(directory, 'fault.mjs');
    await writeFile(
      preload,
      `
      import fs from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const open = fs.open;
      fs.open = async function(path, ...options) {
        const file = await open.call(this, path, ...options);
        if (String(path).endsWith('.ndjson.partial')) {
          const write = file.writeFile.bind(file);
          let count = 0;
          file.writeFile = (...args) => ++count === 3
            ? Promise.reject(Object.assign(new Error('forced disk full'), { code: 'ENOSPC' }))
            : write(...args);
        }
        return file;
      };
      syncBuiltinESMExports();
    `,
    );
    const child = spawn(
      process.execPath,
      [
        '--import',
        preload,
        cliPath,
        '--interval',
        '100',
        '--summary',
        '--output',
        output,
        '--timeline',
        timeline,
        '--',
        process.execPath,
        '-e',
        `setTimeout(() => { console.log('workload-finished'); process.exitCode=${exitCode}; }, 1500)`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '',
      stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk;
    });
    const done = once(child, 'close');
    try {
      await waitUntil(
        () => stderr.includes('Timeline recording stopped'),
        'early timeline diagnostic',
      );
      expect(stdout).not.toContain('workload-finished');
      expect(child.exitCode).toBeNull();
      expect(stderr).toContain('history.ndjson.partial');
      const [code, signal] = await done;
      expect(code).toBe(exitCode || 1);
      expect(signal).toBeNull();
      expect(stdout).toContain('workload-finished');
      expect(stderr.match(/Timeline recording stopped/g)).toHaveLength(1);
      await expect(stat(timeline)).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await stat(`${timeline}.partial`)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(output, 'utf8')).termination.exitCode).toBe(exitCode);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await done;
      }
      await rm(directory, { recursive: true, force: true });
    }
  });
});

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);

/** Keep a parent, child, and grandchild alive in one inherited process group. */
export async function runProcessTree(depth = 2) {
  if (depth === 0) {
    await new Promise((resolveWait) => {
      setTimeout(resolveWait, 1500);
    });
    return;
  }
  const child = spawn(process.execPath, [self, String(depth - 1)], { stdio: 'inherit' });
  const code = await new Promise((resolveExit, reject) => {
    child.once('error', reject);
    child.once('exit', resolveExit);
  });
  if (code !== 0) throw new Error(`Tree child exited with ${code}`);
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  await runProcessTree(Number(process.argv[2] ?? 2));
  console.log('Process-tree member complete.');
}

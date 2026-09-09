import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const name of ['cpu', 'memory', 'process-tree']) {
  console.log(`\nExample: ${name}`);
  const child = spawn(
    process.execPath,
    [
      'dist/cli.js',
      '--interval',
      '100',
      '--compact',
      '--label',
      name,
      '--',
      process.execPath,
      `examples/${name}.mjs`,
    ],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  if (code !== 0) throw new Error(`Example ${name} exited with ${code}`);
}

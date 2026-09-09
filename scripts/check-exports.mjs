import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'run-chart-exports-'));
const npmPath = process.env.npm_execpath;
const options = {
  cwd: root,
  env: { ...process.env, npm_config_cache: join(temporary, 'npm-cache') },
  timeout: 120000,
  maxBuffer: 4 * 1024 * 1024,
};

try {
  const args = [
    '--dry-run=false',
    'pack',
    '--ignore-scripts',
    '--json',
    '--pack-destination',
    temporary,
  ];
  const packed = await execute(
    npmPath ? process.execPath : 'npm',
    npmPath ? [npmPath, ...args] : args,
    options,
  );
  const [tarball] = JSON.parse(packed.stdout);
  const filename = tarball?.filename;
  if (typeof filename !== 'string' || !filename || basename(filename) !== filename)
    throw new Error('npm pack did not return a tarball filename.');
  const analyzed = await execute(
    process.execPath,
    [
      fileURLToPath(
        new URL('../node_modules/@arethetypeswrong/cli/dist/index.js', import.meta.url),
      ),
      join(temporary, filename),
    ],
    options,
  );
  process.stdout.write(analyzed.stdout);
  process.stderr.write(analyzed.stderr);
} catch (error) {
  if (typeof error.stdout === 'string') process.stdout.write(error.stdout);
  if (typeof error.stderr === 'string' && error.stderr) process.stderr.write(error.stderr);
  else console.error(error.message);
  process.exitCode = typeof error.code === 'number' ? error.code : 1;
} finally {
  await rm(temporary, { recursive: true, force: true });
}

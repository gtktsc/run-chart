import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const workload =
  'let sum = 0; for (let i = 0; i < 120000000; i++) sum += Math.sqrt(i % 10000); process.stdout.write(String(sum));';

async function duration(monitored) {
  const args = monitored
    ? ['dist/cli.js', '--quiet-child', '--compact', '--', process.execPath, '-e', workload]
    : ['-e', workload];
  const start = performance.now();
  await execute(process.execPath, args, { cwd: root, timeout: 30000, maxBuffer: 1024 * 1024 });
  return performance.now() - start;
}

console.log(
  'Demonstration only: wall time includes startup, collection, and reporting. Host load and run order affect results.',
);
console.log(
  'Same fixed amount of CPU work per run; no performance threshold or overhead guarantee.',
);
console.log('run\tbare ms\tmonitored ms\tdifference ms');
for (let round = 0; round < 3; round++) {
  let bare;
  let monitored;
  if (round % 2 === 0) {
    bare = await duration(false);
    monitored = await duration(true);
  } else {
    monitored = await duration(true);
    bare = await duration(false);
  }
  console.log(
    `${round + 1}\t${bare.toFixed(1)}\t${monitored.toFixed(1)}\t${(monitored - bare).toFixed(1)}`,
  );
}

import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Synthetic, controlled workloads. Their observed metrics are not golden values.
const [mode, ...args] = process.argv.slice(2);
const self = fileURLToPath(import.meta.url);

if (mode === 'echo') {
  process.stdout.write(`${JSON.stringify(args)}\n`);
  process.stderr.write('child-stderr\n');
} else if (mode === 'stdin') {
  for await (const chunk of process.stdin) process.stdout.write(chunk);
} else if (mode === 'exit') {
  process.exitCode = Number(args[0]);
} else if (mode === 'touch') {
  await writeFile(args[0], 'executed');
} else if (mode === 'cpu') {
  const deadline = performance.now() + Number(args[0] ?? 900);
  let checksum = 0;
  while (performance.now() < deadline) {
    for (let index = 0; index < 10000; index++) checksum += Math.sqrt(index);
  }
  process.stdout.write(`cpu ${checksum > 0}\n`);
} else if (mode === 'memory') {
  const allocation = Buffer.alloc(48 * 1024 * 1024);
  // Touch each page and keep the allocation live through the sampling window.
  for (let offset = 0; offset < allocation.length; offset += 4096) allocation[offset] = 1;
  await new Promise((resolve) => {
    setTimeout(resolve, Number(args[0] ?? 900));
  });
  process.stdout.write(`memory ${allocation[allocation.length - 4096]}\n`);
} else if (mode === 'tree') {
  const depth = Number(args[0] ?? 2);
  if (depth > 0) {
    const child = spawn(process.execPath, [self, 'tree', String(depth - 1)], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
  } else {
    process.stdout.write('tree-ready\n');
    await new Promise((resolve) => {
      setTimeout(resolve, 900);
    });
  }
} else if (mode === 'natural-signal') {
  process.kill(process.pid, 'SIGTERM');
} else if (mode === 'signal') {
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
  process.stdout.write(`ready ${process.pid}\n`);
  setInterval(() => {}, 1000);
} else if (mode === 'api-signal') {
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
  await writeFile(args[0], String(process.pid));
  setInterval(() => {}, 1000);
} else if (mode === 'resistant') {
  process.stdout.on('error', () => {});
  process.on('SIGINT', () => process.stdout.write('resisted SIGINT\n'));
  process.on('SIGTERM', () => process.stdout.write('resisted SIGTERM\n'));
  process.stdout.write(`ready ${process.pid}\n`);
  setInterval(() => {}, 1000);
} else if (mode === 'leader') {
  const child = spawn(process.execPath, [self, 'resistant'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child.stdout.once('data', () => process.stdout.write(`ready ${process.pid} ${child.pid}\n`));
  child.stdout.on('data', (chunk) => {
    if (chunk.toString().includes('resisted')) process.stdout.write(chunk);
  });
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
} else if (mode === 'natural-orphan') {
  const child = spawn(process.execPath, [self, 'resistant'], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  process.stdout.write(`orphan ${child.pid}\n`);
  // Allow several observations before the leader exits naturally.
  setTimeout(() => process.exit(0), 700);
} else {
  throw new Error(`Unknown fixture mode: ${mode}`);
}

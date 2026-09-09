import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Touch and retain 64 MiB long enough to observe several RSS samples. */
export async function runMemoryWorkload() {
  const allocation = Buffer.alloc(64 * 1024 * 1024);
  for (let offset = 0; offset < allocation.length; offset += 4096) allocation[offset] = 1;
  await new Promise((resolveWait) => {
    setTimeout(resolveWait, 1500);
  });
  return allocation[allocation.length - 4096];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Memory workload complete (${(await runMemoryWorkload()) === 1}).`);
}

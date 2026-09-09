import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A bounded CPU workload; observed utilization depends on the host. */
export function runCpuWorkload(durationMs = 1500) {
  const deadline = performance.now() + durationMs;
  let checksum = 0;
  while (performance.now() < deadline) {
    for (let index = 0; index < 10000; index++) checksum += Math.sqrt(index);
  }
  return checksum;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`CPU workload complete (${runCpuWorkload() > 0}).`);
}

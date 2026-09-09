import { MAX_TRACKED_PROCESSES } from '@constants';

import type { ProcessSnapshot } from './types';

/**
 * Keep bounded group identities, prioritizing readable members over explicit read gaps.
 *
 * @param {number} pgid Owned process group identifier.
 * @param {ProcessSnapshot} snapshot Process records and read issues from one collection.
 * @param {ReadonlyMap<number, string>} previous Previously retained process group identities.
 * @returns {Map<number, string>} Readable group identities plus retained explicit read gaps.
 */
export const retainGroupIdentities = (
  pgid: number,
  snapshot: ProcessSnapshot,
  previous: ReadonlyMap<number, string>,
): Map<number, string> => {
  const currentGroup = new Map<number, string>();
  for (const reading of snapshot.processes) {
    if (currentGroup.size >= MAX_TRACKED_PROCESSES) break;
    if (reading.pgid === pgid && !/^[ZXx]/.test(reading.state))
      currentGroup.set(reading.pid, reading.startId);
  }
  const present = new Set(snapshot.processes.map(({ pid }) => pid));
  const unreadable = new Set(snapshot.issues.map(({ pid }) => pid));
  for (const [memberPid, identity] of previous) {
    if (currentGroup.size >= MAX_TRACKED_PROCESSES) break;
    if (!present.has(memberPid) && (unreadable.has(memberPid) || unreadable.has(null)))
      currentGroup.set(memberPid, identity);
  }
  return currentGroup;
};

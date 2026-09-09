import type { DiagnosticStore, GroupIdentity, ProcessSnapshot } from '@services/sampling/types';

/**
 * Verify post-leader ownership; missing observations must not establish group absence.
 *
 * @param {ProcessSnapshot} snapshot Process records and read issues from one collection.
 * @param {number | undefined} rootPid Original root process identifier.
 * @param {GroupIdentity | undefined} known Previously observed original process identities.
 * @param {DiagnosticStore['add']} warn Sink for categorized ownership or signaling warnings.
 * @returns {boolean} Whether observations still establish original group ownership.
 */
export const verifyGroupOwnership = (
  snapshot: ProcessSnapshot,
  rootPid: number | undefined,
  known: GroupIdentity | undefined,
  warn: DiagnosticStore['add'],
): boolean => {
  const members = snapshot.processes.filter(
    (reading) => reading.pgid === rootPid && !/^[ZXx]/.test(reading.state),
  );
  const leader = snapshot.processes.find((reading) => reading.pid === rootPid);
  if (leader && (known?.rootIdentity === undefined || leader.startId !== known.rootIdentity)) {
    warn('GROUP_IDENTITY_CHANGED', 'Process group identity changed; escalation was suppressed.');
    return false;
  }
  const anchored = members.some((reading) => known?.members.get(reading.pid) === reading.startId);
  if (anchored) return true;
  const readable = new Set(snapshot.processes.map(({ pid }) => pid));
  const uncertain = snapshot.issues.some(
    ({ pid }) =>
      pid === null || (!readable.has(pid) && (pid === rootPid || known?.members.has(pid))),
  );
  if (uncertain) throw new Error('Original process group is unreadable.');
  if (members.length === 0) return false;
  // PGID stays reserved while any original member survives, including unobserved descendants.
  // Neither POSIX kill nor second-resolution macOS identities make this check atomic.
  return !leader;
};

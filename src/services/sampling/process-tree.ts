import { MAX_TRACKED_PROCESSES } from '@constants';

import type { ProcessReading, ProcessSnapshot, SelectedTree, TreeIndex } from './types';

const indexSnapshot = (snapshot: ProcessSnapshot): TreeIndex => {
  const byPid = new Map<number, ProcessReading>();
  const present = new Set(snapshot.processes.map(({ pid }) => pid));
  const unreadable = new Set(snapshot.issues.map(({ pid }) => pid));
  const children = new Map<number, ProcessReading[]>();
  for (const reading of snapshot.processes) {
    if (/^[ZXx]/.test(reading.state)) continue;
    byPid.set(reading.pid, reading);
    const siblings = children.get(reading.ppid) ?? [];
    siblings.push(reading);
    children.set(reading.ppid, siblings);
  }
  return { byPid, children, present, unreadable };
};

const excludedDescendants = (
  excluded: ReadonlySet<number>,
  children: ReadonlyMap<number, readonly ProcessReading[]>,
  rootPid: number,
): Set<number> => {
  const ignored = new Set(excluded);
  const ignoredQueue = [...excluded];
  for (let index = 0; index < ignoredQueue.length; index += 1) {
    for (const child of children.get(ignoredQueue[index]!) ?? []) {
      // The command is deliberately a descendant of the monitor.
      if (child.pid === rootPid || ignored.has(child.pid)) continue;
      ignored.add(child.pid);
      ignoredQueue.push(child.pid);
    }
  }
  return ignored;
};

const retainKnown = (
  selected: ReadonlyMap<number, ProcessReading>,
  known: ReadonlyMap<number, string>,
  present: ReadonlySet<number>,
  unreadable: ReadonlySet<number | null>,
  ignored: ReadonlySet<number>,
) => {
  let partial = false;
  const nextKnown = new Map([...selected.values()].map(({ pid, startId }) => [pid, startId]));
  for (const [pid, startId] of known) {
    if (present.has(pid) || ignored.has(pid) || (!unreadable.has(pid) && !unreadable.has(null)))
      continue;
    partial = true;
    if (nextKnown.size < MAX_TRACKED_PROCESSES) nextKnown.set(pid, startId);
  }
  return { known: nextKnown, partial };
};

const isAnchor = (
  reading: ProcessReading,
  rootPid: number,
  reusedRoot: boolean,
  includeGroup: boolean | undefined,
  known: ReadonlyMap<number, string>,
): boolean =>
  (reading.pid === rootPid && !reusedRoot) ||
  (includeGroup !== false && !reusedRoot && reading.pgid === rootPid) ||
  known.get(reading.pid) === reading.startId;

/**
 * Track live and explicitly unreadable identities, including reparented descendants.
 *
 * @param {number} rootPid Original root process identifier.
 * @param {readonly number[]} [excludedPids] Process identifiers excluded together with their descendants.
 * @param {object} [options] Execution or observation settings.
 * @returns {object} Target-tree selection and retained identity-count operations.
 */
export const createProcessTree = (
  rootPid: number,
  excludedPids: readonly number[] = [],
  options: { includeGroup?: boolean } = {},
): {
  select: (snapshot: ProcessSnapshot) => SelectedTree;
  aliveCount: () => number;
} => {
  const excluded = new Set([process.pid, ...excludedPids]);
  let known = new Map<number, string>();
  let rootIdentity: string | undefined;

  return {
    aliveCount: () => known.size,
    select: (snapshot) => {
      const { byPid, children, present, unreadable } = indexSnapshot(snapshot);
      const ignored = excludedDescendants(excluded, children, rootPid);
      const root = byPid.get(rootPid);
      if (rootIdentity === undefined && root && !ignored.has(rootPid)) rootIdentity = root.startId;
      const reusedRoot =
        root !== undefined && rootIdentity !== undefined && root.startId !== rootIdentity;
      const selected = new Map<number, ProcessReading>();
      const queue: ProcessReading[] = [];
      let partial =
        !root ||
        reusedRoot ||
        snapshot.issues.some(
          ({ pid }) => pid === null || (!byPid.has(pid) && (pid === rootPid || known.has(pid))),
        );
      const include = (reading: ProcessReading): void => {
        if (
          ignored.has(reading.pid) ||
          selected.has(reading.pid) ||
          (reading.pid === rootPid && reusedRoot)
        )
          return;
        if (selected.size >= MAX_TRACKED_PROCESSES) {
          partial = true;
          return;
        }
        selected.set(reading.pid, reading);
        queue.push(reading);
      };
      for (const reading of byPid.values()) {
        if (isAnchor(reading, rootPid, reusedRoot, options.includeGroup, known)) include(reading);
      }
      for (let index = 0; index < queue.length; index += 1) {
        for (const child of children.get(queue[index]!.pid) ?? []) include(child);
      }
      const retained = retainKnown(selected, known, present, unreadable, ignored);
      if (retained.partial) partial = true;
      const nextKnown = retained.known;
      known = nextKnown;
      return { processes: [...selected.values()], partial };
    },
  };
};

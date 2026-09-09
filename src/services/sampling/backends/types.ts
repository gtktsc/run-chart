/**
 * Filesystem and host-unit operations used by the Linux backend.
 */
export type LinuxIo = {
  listPids: () => Promise<string[]>;
  readStat: (pid: number, signal?: AbortSignal) => Promise<string>;
  getconf: (name: 'CLK_TCK' | 'PAGESIZE', signal?: AbortSignal) => Promise<string>;
  dispose: () => Promise<void>;
};

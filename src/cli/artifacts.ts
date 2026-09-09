import { type FileHandle, lstat, mkdtemp, open, realpath, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { ERROR_CODES } from '@constants';
import { RunChartError } from '@services/errors';
import { prepareTextFile } from '@services/serialization/files';

import type { StdioOptions } from 'node:child_process';

const nameComparison = new Intl.Collator('en', { usage: 'search', sensitivity: 'accent' });

const possibleAliases = (first: string, second: string): boolean =>
  first.normalize('NFD').toLowerCase() === second.normalize('NFD').toLowerCase() ||
  nameComparison.compare(first, second) === 0;

/**
 * Probe suspicious names in a private directory on the destination filesystem.
 * @param {string} parent - Directory containing both paths.
 * @param {string} first - First normalized filename.
 * @param {string} second - Second normalized filename.
 * @returns {Promise<boolean>} Whether both names identify the same filesystem entry.
 */
const filesystemAliases = async (
  parent: string,
  first: string,
  second: string,
): Promise<boolean> => {
  const probe = await mkdtemp(join(parent, '.run-chart-pathcheck-'));
  const firstPath = join(probe, first);
  let file: FileHandle | undefined;
  try {
    file = await open(firstPath, 'wx', 0o600);
    try {
      await lstat(join(probe, second));
      return true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw cause;
    }
  } finally {
    try {
      await file?.close();
    } finally {
      try {
        if (file) await unlink(firstPath);
      } finally {
        await rmdir(probe);
      }
    }
  }
};

/** Resolve parent aliases and actual filesystem name equivalence before opening any output.
 * @param {readonly (string | undefined)[]} paths - Artifact paths that must be distinct.
 * @returns {Promise<void>} Completion after the operation and cleanup finish.
 */
export const validateArtifactPaths = async (
  paths: readonly (string | undefined)[],
): Promise<void> => {
  const destinations = new Map<string, string[]>();
  for (const path of paths) {
    if (path === undefined) continue;
    if (!path || path.includes('\0'))
      throw new RunChartError(
        ERROR_CODES.INVALID_ARGUMENT,
        'Output requires a nonempty path without NUL.',
      );
    try {
      const absolute = resolve(path);
      const parent = await realpath(dirname(absolute));
      const name = basename(absolute);
      const previous = destinations.get(parent) ?? [];
      for (const known of previous) {
        if (
          name === known ||
          (possibleAliases(name, known) && (await filesystemAliases(parent, name, known)))
        )
          throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Output paths must be different.');
      }
      previous.push(name);
      destinations.set(parent, previous);
    } catch (cause) {
      if (cause instanceof RunChartError) throw cause;
      throw new RunChartError(
        ERROR_CODES.IO,
        'Output directory is unavailable; command was not started.',
        { path, cause },
      );
    }
  }
};

/** Open explicit child logs directly; the monitor never buffers their contents.
 * @param {{ output?: string; childStdout?: string; childStderr?: string; quiet?: boolean; otherPaths?: readonly string[]; }} options - Options controlling the operation.
 * @returns {Promise<object>} Prepared result output, child streams, and cleanup callbacks.
 */
export const prepareRunArtifacts = async (options: {
  output?: string;
  childStdout?: string;
  childStderr?: string;
  quiet?: boolean;
  otherPaths?: readonly string[];
}) => {
  await validateArtifactPaths([
    options.output,
    options.childStdout,
    options.childStderr,
    ...(options.otherPaths ?? []),
  ]);
  let result: Awaited<ReturnType<typeof prepareTextFile>> | undefined;
  const logs: { path: string; file: FileHandle }[] = [];
  let closed = false;
  const closeLogs = async () => {
    if (closed) return;
    closed = true;
    const outcomes = await Promise.allSettled(logs.map(({ file }) => file.close()));
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  };
  const dispose = async (discardLogs = false) => {
    try {
      await closeLogs();
    } finally {
      try {
        await result?.dispose();
      } finally {
        if (discardLogs)
          await Promise.all(
            logs.map(async ({ path }) => {
              try {
                await unlink(path);
              } catch (cause) {
                if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
              }
            }),
          );
      }
    }
  };
  try {
    if (options.output !== undefined) result = await prepareTextFile(options.output);
    const streams: StdioOptions = [
      'inherit',
      options.quiet ? 'ignore' : 'inherit',
      options.quiet ? 'ignore' : 'inherit',
    ];
    for (const [index, path] of [
      [1, options.childStdout],
      [2, options.childStderr],
    ] as const) {
      if (path === undefined) continue;
      const file = await open(path, 'wx', 0o600);
      logs.push({ path, file });
      streams[index] = file.fd;
    }
    return { result, stdio: streams, closeLogs, dispose };
  } catch (cause) {
    await dispose(true);
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(
      (cause as NodeJS.ErrnoException).code === 'EEXIST' ? ERROR_CODES.FILE_EXISTS : ERROR_CODES.IO,
      'Cannot prepare child log files; command was not started.',
      { cause },
    );
  }
};

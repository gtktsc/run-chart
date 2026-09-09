import type { CommandSpec, RunOptions } from '@model';
import type { CommandObservation } from '@model/live';
import { runCommandWithDependencies } from '@services/command/run';
import type { RunDependencies } from '@services/command/types';

import { createLiveChannel } from './channel';

/**
 * Internal dependency boundary for live execution and artifact sinks.
 *
 * @param {CommandSpec} command Program, literal arguments, and optional execution environment.
 * @param {RunOptions} [options] Execution or observation settings.
 * @param {RunDependencies} [dependencies] Injected runtime operations and sample observer.
 * @returns {CommandObservation} Live sample iterable and independent final command result.
 */
export const observeCommandWithDependencies = (
  command: CommandSpec,
  options: RunOptions = {},
  dependencies: RunDependencies = {},
): CommandObservation => {
  const channel = createLiveChannel();
  const result = runCommandWithDependencies(command, options, {
    ...dependencies,
    onSample: (sample, sequence) => {
      channel.publish(sample, sequence);
      dependencies.onSample?.(sample, sequence);
    },
  });
  void result.then(channel.close, channel.close);
  return { samples: channel.samples, result };
};

/**
 * Run a command with bounded latest-only live updates and an independent final result.
 *
 * @param {CommandSpec} command Program, literal arguments, and optional execution environment.
 * @param {RunOptions} [options] Execution or observation settings.
 * @returns {CommandObservation} Live sample iterable and independent final command result.
 */
export const observeCommand = (command: CommandSpec, options?: RunOptions): CommandObservation =>
  observeCommandWithDependencies(command, options);

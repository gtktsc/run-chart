/** Executed directly, without a shell. Execution details never enter RunResult.
 */
export type CommandSpec = Readonly<{
  program: string;
  args: readonly string[];
  cwd?: string;
  /** Environment overrides merged with the current environment. */
  env?: Readonly<Record<string, string | undefined>>;
}>;

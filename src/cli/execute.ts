import { TOOL_VERSION } from '@constants';

import { executeAttach } from './attach';
import { doctorReport } from './doctor';
import { helpText } from './help';
import { executeHistory } from './history';
import { errorExitCode, writeDiagnostic, writeText } from './output';
import { parseCli } from './parse';
import { executeRepeat } from './repeat';
import { executeRun } from './run';
import { executeCompare, executeShow } from './saved';

/** Dispatch commands and report failures without exposing execution details.
 * @param {readonly string[]} argv - Command-line arguments excluding the executable and script.
 * @returns {Promise<number>} Exit status preserving command or interruption outcomes.
 */
export const executeCli = async (argv: readonly string[]): Promise<number> => {
  try {
    const parsed = parseCli(argv);
    switch (parsed.mode) {
      case 'help':
        await writeText(process.stdout, helpText(parsed.command));
        return 0;
      case 'version':
        await writeText(process.stdout, `${TOOL_VERSION}\n`);
        return 0;
      case 'doctor':
        await writeText(process.stdout, await doctorReport());
        return 0;
      case 'history':
        return await executeHistory(parsed);
      case 'compare':
        return await executeCompare(parsed);
      case 'show':
        await executeShow(parsed);
        return 0;
      case 'run':
        return await executeRun(parsed);
      case 'attach':
        return await executeAttach(parsed);
      case 'repeat':
        return await executeRepeat(parsed);
    }
  } catch (cause) {
    await writeDiagnostic(cause);
    return errorExitCode(cause);
  }
};

import { MAX_DIAGNOSTICS } from '@constants';
import type { Diagnostic } from '@model';

import type { DiagnosticStore } from './types';

/**
 * Bound diagnostic categories and text without keeping raw OS error messages.
 * @returns {DiagnosticStore} Bounded diagnostic accumulator returning independent entries.
 */
export const createDiagnostics = (): DiagnosticStore => {
  const entries = new Map<string, Diagnostic>();
  return {
    add: (code, message) => {
      const key = code.slice(0, 80);
      const existing = entries.get(key);
      if (existing)
        entries.set(key, {
          ...existing,
          count: Math.min(Number.MAX_SAFE_INTEGER, existing.count + 1),
        });
      else if (entries.size < MAX_DIAGNOSTICS)
        entries.set(key, { code: key, message: message.slice(0, 400), count: 1 });
    },
    values: () => [...entries.values()].map((entry) => ({ ...entry })),
  };
};

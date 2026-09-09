import type { TerminalEscapeState } from './types';

const nextEscapeState = (
  state: Exclude<TerminalEscapeState, 'text'>,
  character: string,
  code: number,
): TerminalEscapeState => {
  if (state === 'string' || state === 'string-escape') {
    if (code === 7 || code === 0x9c || (state === 'string-escape' && character === '\\'))
      return 'text';
    return code === 27 ? 'string-escape' : 'string';
  }
  if (state === 'csi') return code >= 0x40 && code <= 0x7e ? 'text' : state;
  if (character === '[') return 'csi';
  if (']PX^_'.includes(character)) return 'string';
  if (code < 0x20 || code > 0x2f) return 'text';
  return state;
};

/** Removes terminal escape sequences, controls and bidi overrides, then bounds UTF-16 length.
 * @param {string} text - Text to format or write.
 * @param {number} [maxLength] - Maximum UTF-16 length after sanitization.
 * @returns {string} Formatted text.
 */
export const safeTerminalText = (text: string, maxLength = 256): string => {
  const limit = Number.isFinite(maxLength)
    ? Math.max(0, Math.min(4096, Math.floor(maxLength)))
    : 256;
  let result = '';
  let state: TerminalEscapeState = 'text';
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (state !== 'text') {
      state = nextEscapeState(state, character, code);
      continue;
    }
    if (code === 27) {
      state = 'escape';
      continue;
    }
    if (code === 0x9b) {
      state = 'csi';
      continue;
    }
    if ([0x90, 0x98, 0x9d, 0x9e, 0x9f].includes(code)) {
      state = 'string';
      continue;
    }
    if (
      code < 32 ||
      (code >= 127 && code <= 159) ||
      /[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(character)
    )
      continue;
    if (result.length + character.length > limit) break;
    result += character;
  }
  return result;
};

const displaySegments = (text: string): { text: string; width: number }[] => {
  if (/^[ -~]*$/.test(text))
    return Array.from(text, (character) => ({ text: character, width: 1 }));
  const segments = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text);
  return Array.from(segments, ({ segment }) => {
    const wide =
      segment.includes('\ufe0f') ||
      /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u1100-\u115f\u2329\u232a\u2e80-\u303e\u31c0-\u31ef\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/u.test(
        segment,
      );
    return { text: segment, width: /^\p{Mark}+$/u.test(segment) ? 0 : wide ? 2 : 1 };
  });
};

/** Wraps sanitized prose by display cells, preserving complete graphemes in public labels.
 * @param {string} text - Text to format or write.
 * @param {number} width - Available terminal width in display cells.
 * @returns {string} Formatted text.
 */
export const wrapTerminalText = (text: string, width: number): string => {
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;
  for (const word of text.split(' ')) {
    const segments = displaySegments(word);
    const wordWidth = segments.reduce((total, entry) => total + entry.width, 0);
    if (line && lineWidth + wordWidth + 1 > width) {
      lines.push(line);
      line = '';
      lineWidth = 0;
    }
    if (wordWidth <= width) {
      lineWidth += wordWidth + Number(line.length > 0);
      line += `${line ? ' ' : ''}${word}`;
    } else {
      for (const entry of segments) {
        if (lineWidth + entry.width > width) {
          lines.push(line);
          line = '';
          lineWidth = 0;
        }
        line += entry.text;
        lineWidth += entry.width;
      }
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
};

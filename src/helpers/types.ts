/** Parser state while discarding terminal control sequences.
 */
export type TerminalEscapeState = 'text' | 'escape' | 'csi' | 'string' | 'string-escape';

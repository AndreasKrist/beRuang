/*
 * What a connected Claude may do, chosen in Settings. The server checks it with every change (`claudeChanges.ts`).
 * The value is what counts until someone chooses.
 */
export const CLAUDE_MAY = { createTasks: true, changeTasks: true, finishTasks: false, writeThoughts: true, addCards: true, planDay: true, suggestContext: true };
export type ClaudeAbility = keyof typeof CLAUDE_MAY;
export const ABILITIES = Object.keys(CLAUDE_MAY) as ClaudeAbility[];
/** Already on the list, but nothing uses them yet. */
export const LATER: ClaudeAbility[] = ['writeThoughts', 'addCards', 'planDay'];

export const mayClaude = (chosen: Record<string, boolean> | undefined, ability: ClaudeAbility): boolean => chosen?.[ability] ?? CLAUDE_MAY[ability];

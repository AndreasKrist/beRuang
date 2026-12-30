import { v, type Infer } from 'convex/values';

/** What a note from Claude can be. `progress` is how far the work got, `prompt` is one to copy. */
export const noteKind = v.union(v.literal('plan'), v.literal('draft'), v.literal('summary'), v.literal('checklist'), v.literal('progress'), v.literal('prompt'), v.literal('other'));
export type NoteKind = Infer<typeof noteKind>;
/** What a kept prompt is meant for. */
export const promptFor = v.union(v.literal('claude'), v.literal('claude-code'), v.literal('other'));
export const PROMPT_FOR = promptFor.members.map((m) => m.value);

export const NOTE_KINDS = noteKind.members.map((m) => m.value);

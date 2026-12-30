import { v } from 'convex/values';
import { plainTitle } from '../src/utils/plainTitle';
import { MOST_BODY } from '../src/utils/taskMerge';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { randomHex, sha256Hex } from './auth';
import { byLine, changes, itemUrl, oneLine, ownSpace, printOf, record, refuse, roomFor, tail, webAddress, type Caller, type Done } from './claudeChanges';
import { promptFor } from './noteKinds';
import { markRecallSourceEdited } from './recall';
import { nextStamp, sanitizeTags } from './workspace';

/* What a connected Claude can do with thoughts: write new ones, add to the end of one, and keep prompts. It never replaces what is there. */

type Thought = Omit<Doc<'thoughts'>, '_id' | '_creationTime'>;
const PROMPT = 'prompt';
const nameOf = (t: Pick<Thought, 'title' | 'body'>) => plainTitle(t.title) || plainTitle(t.body.trim().split('\n')[0]).slice(0, 90) || 'Untitled thought';
const shown = (t: Thought) => ({ id: t.clientId, title: nameOf(t), url: itemUrl('thought', t.clientId, t.spaceId), space_id: t.spaceId });

async function insert(ctx: MutationCtx, who: Caller, space: Doc<'spaces'>, wish: Pick<Thought, 'title' | 'body' | 'tags'> & Partial<Thought>): Promise<Thought> {
  const { ownerId, user, connection } = who;
  await roomFor(ctx, who, 'thoughts', (l) => (l.maxNotes !== null && l.maxCommonplace !== null ? l.maxNotes + l.maxCommonplace : null));
  const now = Date.now();
  const thought: Thought = {
    ownerId, clientId: `th-${now.toString(36)}-${randomHex(5)}`, spaceId: space.clientId, pinned: false, createdAt: now, updatedAt: now, addedByName: user.name, addedByUserId: ownerId,
    isPrompt: wish.tags.includes(PROMPT) || undefined, byClaude: { connectionId: connection._id, name: connection.clientName, at: now }, ...wish,
  };
  await ctx.db.insert('thoughts', thought);
  return thought;
}
const written = async (ctx: MutationCtx, who: Caller, tool: string, t: Thought, after: object = {}) =>
  String(await record(ctx, who, who.callHash, { tool, targetKind: 'thought', targetId: t.clientId, spaceId: t.spaceId, title: nameOf(t), after: { print: await printOf(t), ...after } }));

const text = v.optional(v.string());
export const createThought = changes('writeThoughts', {
  space_id: v.string(), title: v.string(), body: v.string(), tags: v.optional(v.array(v.string())), source: v.optional(v.object({ title: text, url: text })), dedupe_key: text,
}, async (ctx, who, a): Promise<Done> => {
  const space = await ownSpace(ctx, who, a.space_id);
  const key = a.dedupe_key?.trim();
  const dedupe = key ? await sha256Hex(key) : undefined;
  const before = dedupe && (await ctx.db.query('thoughts').withIndex('by_owner_dedupe', (q) => q.eq('ownerId', who.ownerId).eq('dedupe', dedupe)).first());
  if (before) return { text: `Nothing new was saved: "${nameOf(before)}" (thought id: ${before.clientId}) is already there for this dedupe_key. ${itemUrl('thought', before.clientId, before.spaceId)}`, about: { already_there: true, thought: shown(before) } };
  const url = a.source?.url?.trim() ? webAddress(a.source.url) : undefined;
  const thought = await insert(ctx, who, space, {
    title: oneLine(a.title).slice(0, 200), body: a.body, tags: [...new Set(sanitizeTags(a.tags ?? []))], sourceUrl: url, sourceTitle: oneLine(a.source?.title ?? '').slice(0, 200) || undefined, dedupe,
  });
  const action = await written(ctx, who, 'create_thought', thought);
  return { text: `Saved the thought **${nameOf(thought)}** (thought id: ${thought.clientId}) in ${space.name}. ${itemUrl('thought', thought.clientId, thought.spaceId)}\n${tail(action)}`, about: { action_id: action, thought: shown(thought) } };
});

export const appendToThought = changes('writeThoughts', { thought_id: v.string(), text: v.string() }, async (ctx, who, a): Promise<Done> => {
  const { ownerId } = who;
  const thought = await ctx.db.query('thoughts').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.thought_id)).first()
    ?? refuse('There is no thought with this id in the user’s own spaces.');
  // What is there stays exactly as it is, down to the last space: an open tab finds the added part by that.
  const old = thought.body;
  const body = `${old.trim() ? `${old}\n\n` : ''}${await byLine(ctx, who)}\n${a.text.trim()}`;
  if (body.length > MOST_BODY) refuse(`A thought holds ${MOST_BODY} characters and this one has ${old.length}, so this doesn’t fit. Nothing was changed. create_thought makes a new one.`);
  const updatedAt = nextStamp(thought.updatedAt);
  await ctx.db.patch(thought._id, { body, updatedAt });
  await markRecallSourceEdited(ctx, ownerId, 'thought', thought.clientId);
  const action = String(await record(ctx, who, who.callHash, {
    tool: 'append_to_thought', targetKind: 'thought', targetId: thought.clientId, spaceId: thought.spaceId, title: nameOf(thought),
    before: { bodyLength: old.trim() ? old.length : 0 }, after: { print: await printOf({ ...thought, body }) }, stampBefore: thought.updatedAt,
  }));
  return { text: `Added to the end of **${nameOf(thought)}** (thought id: ${thought.clientId}). What was there is unchanged. ${itemUrl('thought', thought.clientId, thought.spaceId)}\n${tail(action)}`, about: { action_id: action, thought: shown(thought), characters: body.length } };
});

export const savePrompt = changes('writeThoughts', { space_id: v.string(), title: v.string(), body: v.string(), for: promptFor, task_id: text }, async (ctx, who, a): Promise<Done> => {
  const { ownerId } = who;
  const space = await ownSpace(ctx, who, a.space_id);
  const task = a.task_id === undefined ? null : await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.task_id!)).first() ?? refuse('There is no task with this id in the user’s own spaces, so the prompt wasn’t saved.');
  const prompt = await insert(ctx, who, space, { title: oneLine(a.title).slice(0, 200), body: a.body, tags: [PROMPT], promptFor: a.for });
  if (task) {
    await roomFor(ctx, who, 'connections', (l) => l.maxConnections);
    await connect(ctx, ownerId, task.clientId, prompt.clientId, prompt.spaceId);
  }
  const action = await written(ctx, who, 'save_prompt', prompt, { taskId: task?.clientId });
  return {
    text: `Saved the prompt **${nameOf(prompt)}** (thought id: ${prompt.clientId}) in ${space.name}${task ? `, connected to the task "${plainTitle(task.title)}"` : ''}. The user finds it under Thoughts > Prompt and can copy it with one button. ${itemUrl('thought', prompt.clientId, prompt.spaceId)}\n${tail(action)}`,
    about: { action_id: action, prompt: { ...shown(prompt), for: a.for }, task_id: task?.clientId },
  };
});

/** Between a task and a thought, like one someone makes in the app. */
export async function connect(ctx: MutationCtx, ownerId: string, taskId: string, thoughtId: string, spaceId: string): Promise<void> {
  await ctx.db.insert('connections', { ownerId, clientId: `conn-${Date.now().toString(36)}-${randomHex(5)}`, spaceId, fromId: taskId, fromType: 'todo', toId: thoughtId, toType: 'thought', label: 'linked', createdAt: Date.now() });
}

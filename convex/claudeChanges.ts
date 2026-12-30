import { ConvexError, v, type ObjectType, type PropertyValidators } from 'convex/values';
import { mayClaude, type ClaudeAbility } from '../src/utils/claudeMay';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import { sha256Hex } from './auth';
import { appUrl } from './mail';
import { requireMcpUser, zoneOf, type McpUser } from './mcpAuth';
import { WRITE } from './oauthRules';
import { countForNew } from './ownedCounts';
import { resolveEffectivePlanForUser, type EffectivePlan } from './plansHelper';

/*
 * The one way for Claude to change something (docs/claude-connector.md): the connection must be allowed to, the person
 * must not have turned it off, and what was done is written down so that it can be shown and taken back.
 */

/** What Claude is told, in words and as data. */
export interface Done { text: string; about: Record<string, unknown> }

/** Stops, takes back what this call already did, and tells Claude why. `mcp.ts` makes it an answer. */
export function refuse(text: string): never { throw new ConvexError({ refused: text }); }
export const refusalOf = (err: unknown): string | null => {
  const data = err instanceof ConvexError ? err.data as unknown : null;
  return data && typeof data === 'object' && 'refused' in data ? String(data.refused) : null;
};

/** The names in Settings, in both languages, because Claude talks to the person in one of them. */
export const NAMES: Record<ClaudeAbility, string> = {
  createTasks: 'Create new tasks / Membuat tugas baru',
  changeTasks: 'Change tasks / Mengubah tugas',
  finishTasks: 'Mark tasks as done / Menandai tugas selesai',
  writeThoughts: 'Create and add to thoughts / Membuat dan menambah pikiran',
  addCards: 'Add cards to the Board / Menambah kartu Papan',
  planDay: 'Write the plan of the day / Menulis rencana hari',
  suggestContext: 'Suggest changes to what you wrote for it / Mengusulkan perubahan pada yang kamu tulis untuknya',
};
const turnedOff = (ability: ClaudeAbility) => `Nothing was changed. The user turned this off in beRuang: Settings > Claude > "${NAMES[ability]}". They can turn it on there and ask again.`;
/** For connections from before `beruang.write`. An answer and not a 403, which would make a good connection look broken. */
export const NOT_ALLOWED = 'Nothing was changed. This connection may read beRuang and add notes to tasks, but not change anything else: it was made before that was possible. The user can allow it in beRuang: Settings > Claude > "Update permission" ("Perbarui izin"), which disconnects and connects again. Everything else keeps working until then.';

export const taskUrl = (id: string): string => `${appUrl()}/?task=${encodeURIComponent(id)}`;
/** Where an item is in the app. */
export function itemUrl(kind: string, id: string, spaceId: string): string {
  if (kind === 'todo') return taskUrl(id);
  const at = `${appUrl()}/?space=${encodeURIComponent(spaceId)}`;
  return kind === 'thought' ? `${at}&view=thoughts&note=${encodeURIComponent(id)}` : kind === 'canvas_item' ? `${at}&view=moodboard` : appUrl();
}
export const tail = (action: string) => `Action id: ${action} (undo_last_change takes it back).`;

/** One line, without marks that turn text around or can't be seen. */
export const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
/** A http or https address. It is only kept: nothing here ever opens it. */
export function webAddress(raw: string, most = 2000): string {
  let url: URL | null = null;
  try { url = new URL(raw.trim()); } catch { /* answered below */ }
  return url && ['http:', 'https:'].includes(url.protocol) && url.href.length <= most ? url.href : refuse(`The url must be a http or https address of at most ${most} characters. Leave it out if there is none.`);
}

export async function ownSpace(ctx: QueryCtx, { ownerId }: McpUser, id: string): Promise<Doc<'spaces'>> {
  const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
  return space ?? refuse(`There is no space with the id "${id}" among the user’s own spaces. Ids come from list_spaces.`);
}

/** Refuses when the plan of the person has no room for this many more. */
export async function roomFor(ctx: MutationCtx, { ownerId, user }: McpUser, kind: 'thoughts' | 'todos' | 'canvasItems' | 'connections', limitOf: (limits: EffectivePlan['limits']) => number | null, adding = 1): Promise<void> {
  const plan = await resolveEffectivePlanForUser(ctx, user);
  const most = limitOf(plan.limits);
  if (most === null) return;
  const room = most - (await countForNew(ctx, ownerId, kind, most, adding));
  const what = { thoughts: 'thoughts', todos: 'tasks', canvasItems: 'cards', connections: 'connections' }[kind];
  if (room < adding) refuse(`Nothing was saved. The user’s ${plan.name} plan has room for ${most} ${what}, and ${room > 0 ? `only ${room} more fit` : 'it is full'}. They can delete some in beRuang.`);
}

/** Above what Claude adds to a text of the person: from whom, and the day. */
export async function byLine(ctx: QueryCtx, who: McpUser): Promise<string> {
  const lang = who.user.language === 'id' ? 'id-ID' : 'en-GB';
  return `[Claude, ${new Date(Date.now()).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: await zoneOf(ctx, who) })}]`;
}

/**
 * What a person can change in a thought or a card, as a hash: when it is another one by now, someone changed it since.
 * What the app finds out about a link by itself isn't in it, nor where a card stands.
 */
export function printOf(item: Partial<Doc<'thoughts'>> | Partial<Doc<'canvasItems'>>, untitled = false): Promise<string> {
  const i = item as Partial<Doc<'thoughts'> & Doc<'canvasItems'>>;
  return sha256Hex(JSON.stringify([untitled ? '' : i.title ?? '', i.body ?? '', i.content ?? '', i.passage ?? '', i.tags ?? [], i.pinned ?? false, i.sourceUrl ?? '', i.linkUrl ?? '', i.collection ?? '', i.swatches ?? [], i.followUps?.map((f) => f.text) ?? [], i.attachments?.map((a) => a.id) ?? [], i.storageId ?? '', i.spaceId ?? '']));
}

export type Caller = McpUser & { callHash: string };

/** Sending the same call again this soon is a retry, not a new wish. */
const RETRY_MS = 2 * 60_000;
async function sameCall(ctx: QueryCtx, { ownerId, connection, callHash }: Caller): Promise<Done | null> {
  const last = await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', ownerId).gt('createdAt', Date.now() - RETRY_MS)).order('desc').first();
  if (!last || last.callHash !== callHash || last.connectionId !== connection._id || last.undoneAt) return null;
  const rows = last.batchId ? await batchOf(ctx, last) : [last];
  return {
    text: `This exact call was already done a moment ago, so nothing was done twice.\n${rows.map((r) => `- ${r.title} (id: ${r.targetId}): ${itemUrl(r.targetKind, r.targetId, r.spaceId)}`).join('\n')}\nAction id: ${rows[0]._id}`,
    about: { already_done: true, action_id: String(rows[0]._id), items: rows.map((r) => ({ id: r.targetId, title: r.title, url: itemUrl(r.targetKind, r.targetId, r.spaceId) })) },
  };
}

/** All rows of one call. They have the same moment, so the index finds them together. */
export const batchOf = async (ctx: QueryCtx, row: Doc<'claudeActions'>): Promise<Doc<'claudeActions'>[]> =>
  (await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', row.ownerId).eq('createdAt', row.createdAt)).collect()).filter((r) => r.batchId === row.batchId);

/** One tool that changes something. */
export const changes = <A extends PropertyValidators>(ability: ClaudeAbility | null, args: A, handler: (ctx: MutationCtx, who: Caller, args: ObjectType<A>) => Promise<Done>) =>
  internalMutation({
    args: { tokenHash: v.string(), callHash: v.string(), args: v.object(args) },
    handler: async (ctx, all): Promise<Done> => {
      const who: Caller = { ...(await requireMcpUser(ctx, all.tokenHash as string, WRITE)), callHash: all.callHash as string };
      if (ability && !mayClaude(who.user.claudeMay, ability)) refuse(turnedOff(ability));
      return (ability && await sameCall(ctx, who)) || handler(ctx, who, all.args as ObjectType<A>);
    },
  });

interface Action {
  tool: string; targetKind: string; targetId: string; spaceId: string; title: string; count?: number;
  before?: object; after?: object; stampBefore?: number; stamp?: number; batchId?: string; createdAt?: number;
}
/** Fields that were empty before are kept as null: JSON would leave them out, and then nobody could tell what to empty again. */
const written = (value: object | undefined) => value && JSON.stringify(value, (_k, x) => (x === undefined ? null : x));

export async function record(ctx: MutationCtx, { ownerId, connection }: McpUser, callHash: string, { before, after, title, ...action }: Action): Promise<Id<'claudeActions'>> {
  return ctx.db.insert('claudeActions', {
    ownerId, connectionId: connection._id, clientName: connection.clientName, ...action, title: title.slice(0, 120),
    before: written(before), after: written(after), callHash, createdAt: action.createdAt ?? Date.now(),
  });
}

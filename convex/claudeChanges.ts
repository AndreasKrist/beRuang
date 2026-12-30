import { ConvexError, v, type ObjectType, type PropertyValidators } from 'convex/values';
import { mayClaude, type ClaudeAbility } from '../src/utils/claudeMay';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import { appUrl } from './mail';
import { requireMcpUser, type McpUser } from './mcpAuth';
import { WRITE } from './oauthRules';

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

export type Caller = McpUser & { callHash: string };

/** Sending the same call again this soon is a retry, not a new wish. */
const RETRY_MS = 2 * 60_000;
async function sameCall(ctx: QueryCtx, { ownerId, connection, callHash }: Caller): Promise<Done | null> {
  const last = await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', ownerId).gt('createdAt', Date.now() - RETRY_MS)).order('desc').first();
  if (!last || last.callHash !== callHash || last.connectionId !== connection._id || last.undoneAt) return null;
  const rows = last.batchId ? await batchOf(ctx, last) : [last];
  return {
    text: `This exact call was already done a moment ago, so nothing was done twice.\n${rows.map((r) => `- ${r.title} (id: ${r.targetId}): ${taskUrl(r.targetId)}`).join('\n')}\nAction id: ${rows[0]._id}`,
    about: { already_done: true, action_id: String(rows[0]._id), items: rows.map((r) => ({ id: r.targetId, title: r.title, url: taskUrl(r.targetId) })) },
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

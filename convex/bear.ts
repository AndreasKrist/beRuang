import { v } from 'convex/values';
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { requireSessionUser } from './auth';
import { chargeInteractive, readAiFeatureFlags } from './aiRecap';
import { isBearAiOn, selectPrivateThoughtsForRecap, stripInternalIdsFromText } from './aiRecapHelpers';
import { enforceRateLimit } from './rateLimit';
import { resolveEffectivePlanForUser } from './plansHelper';
import { isPlausibleLocalDay, RECALL_MAX_ACTIVE_CARDS } from './recallHelpers';
import { enforceWorkspaceWriteLimit, patchWorkspaceNote, readWorkspaceRows, resolveWritableSpaceOwner } from './workspace';
import { checkedText, checkSize, fail, nextState, preview, step, tool, validateTool, type BearResult, type Step } from './bearTools';
import { markRecallSourceEdited } from './recall';
import { parseNote } from '../src/utils/noteBlocks';
import { freeSpot } from '../src/utils/canvasGeometry';

const DAY = 86400000;
const sessionToken = v.string();
const today = v.string();

async function access(ctx: MutationCtx, token: string, recall = false) {
  const user = await requireSessionUser(ctx, token);
  const flags = await readAiFeatureFlags(ctx);
  const profile = await ctx.db.get('users', user.userDocId);
  if (!flags.master || !flags.chat || !isBearAiOn(profile)) fail('off');
  if (recall && (!flags.recall || profile?.recallEnabled === false)) fail('recall');
  return user;
}

function one<T>(rows: T[], code = 'which'): T {
  if (rows.length !== 1) fail(rows.length || code === 'space' ? code : 'missing');
  return rows[0];
}

async function fingerprint(value: unknown) {
  // A later batch and its Undo advance the editor timestamp. Compare the
  // restored contents and row identity, so earlier batches stay reversible.
  if (value && typeof value === 'object' && 'clientId' in value && 'updatedAt' in value) {
    const { updatedAt, ...data } = value;
    value = data;
  }
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

type Row = Doc<'thoughts'> | Doc<'canvasItems'> | Doc<'todos'>;
const kindOf = (row: Row) => 'body' in row ? 'thought' : 'content' in row ? 'canvas_item' : 'todo';
const body = (row: Row) => 'body' in row ? row.body : 'content' in row ? row.content : '';
const label = (row: Row) => stripInternalIdsFromText(row.title?.trim() || body(row).trim().split('\n')[0] || ('passage' in row && row.passage) || '').slice(0, 140);
const norm = (s: string) => s.trim().toLowerCase();
const matches = (row: Row, q: string) => q === '*' || norm([
  row.title, body(row), ...('tags' in row ? row.tags ?? [] : []),
  ...('body' in row ? [row.passage, row.sourceTitle] : []),
].join(' ')).includes(norm(q).replace(/^#/, ''));
const timestamp = (row: Row) => 'createdAt' in row ? row.createdAt : row.updatedAt;

export const resolve = internalMutation({
  args: {
    sessionToken, today, calls: v.array(tool), current: v.optional(v.string()), selected: v.optional(v.string()),
    offset: v.number(),
  },
  handler: async (ctx, args) => {
    const { calls, current, selected, today, offset } = args;
    const { userId } = await access(ctx, args.sessionToken, calls.some(c => c.name.includes('recall')));
    if (!isPlausibleLocalDay(today, Date.now()) || !Number.isInteger(offset) || Math.abs(offset) > 840) fail('date');
    checkSize(calls.length);
    const ws = await readWorkspaceRows(ctx, userId);
    const shared = new Set((await ctx.db.query('spaceMembers').withIndex('by_owner_space', q =>
      q.eq('spaceOwnerId', userId)).collect()).map(m => m.spaceClientId));
    const isShared = (id: string) => shared.has(id) || ws.sharedSpaceIds.has(id);
    const byId = (id: string) => one(ws.spaces.filter(s => s.clientId === id), 'space');
    const space = (name?: string) => {
      const match = name && name !== '@current'
        ? one(ws.spaces.filter(s => norm(s.name) === norm(name)), 'space')
        : current ? byId(current) : one(ws.spaces, 'space');
      return byId(match.clientId);
    };
    const rows: Row[] = [...ws.thoughts, ...ws.canvasItems, ...ws.todos];
    function find(query: string, source?: string, kind?: string, limit?: number) {
      const place = source ? space(source) : null;
      const result = rows.filter(r => {
        if (place && place.clientId !== r.spaceId) return false;
        if (!place && r.ownerId !== userId) return false;
        if (kind === 'task' ? !('done' in r) : 'done' in r) return false;
        if (kind === 'card' && !('content' in r)) return false;
        if (kind === 'thought' && !('body' in r)) return false;
        if (kind === 'checklist' && (!('body' in r) || !parseNote(r.body).some(b => b.kind === 'check'))) return false;
        return matches(r, query);
      }).sort((a,b) => timestamp(b) - timestamp(a));
      return result.slice(0, limit);
    }
    function single(query: string, source?: string, kind?: string) {
      const list = find(query, source, kind);
      const exact = list.filter(r => norm(label(r)) === norm(query) || (query === '*' && r.clientId === selected));
      return one(exact.length ? exact : list);
    }
    const steps: Step[] = [];
    const links: NonNullable<BearResult['links']> = [];
    let context: string[] = [];
    let review: BearResult['review'];
    let summary: number | undefined;
    let searchTerm: string | undefined;
    const reads: { tool: string; itemIds: string[] }[] = [];
    function search(query: string, source?: string, kind?: string, limit = 12) {
      if (searchTerm === query && !source && !kind) return;
      if (links.length) fail('which');
      searchTerm = !source && !kind ? query : undefined;
      const found = find(query, source, kind, limit);
      if (!found.length) fail('missing');
      reads.push({ tool: 'search_notes', itemIds: found.map(r => r.clientId) });
      for (const row of found) links.push({ kind: kindOf(row), id: row.clientId, spaceId: row.spaceId, label: label(row) });
      // The provider never sees a collaborator's text, photos, task data or link metadata.
      const own = found.filter(r => r.ownerId === userId && !isShared(r.spaceId));
      context = selectPrivateThoughtsForRecap(own.filter((r): r is Doc<'thoughts'> | Doc<'canvasItems'> => !('done' in r)).map(r => ({
        id: r.clientId, spaceId: r.spaceId, title: r.title, body: body(r),
        passage: 'body' in r ? r.passage : undefined, tags: r.tags ?? [],
        createdAt: timestamp(r), updatedAt: r.updatedAt,
        addedByUserId: 'body' in r ? r.addedByUserId : undefined,
      })), userId, 12).map(t => [t.title, t.text, ...t.tags].join(' '));
    }
    function base(tool: string, dest: Doc<'spaces'>, kind: Step['kind'], name: string): Step {
      if (!dest.ownerId) fail('space');
      const prefix = kind === 'canvas_item' ? 'ci' : kind === 'thought' ? 'th' : 'todo';
      const random = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
      return { tool, kind, id: [prefix, Date.now().toString(36), random].join('-'), owner: dest.ownerId, spaceId: dest.clientId,
        space: dest.name, shared: isShared(dest.clientId), label: checkedText(name) };
    }
    async function existing(name: string, row: Row) {
      const s = base(name, byId(row.spaceId), kindOf(row), label(row));
      if (row.ownerId !== s.owner || !row.clientId || row.clientId.length > 64) fail('invalid');
      return { ...s, id: row.clientId, before: await fingerprint(row) };
    }
    for (const call of calls) {
      validateTool(call, today);
      await chargeInteractive(ctx, userId);
      const name = call.name;
      switch (call.name) {
        case 'search_notes':
          search(call.query, call.space, call.kind, call.limit);
          break;
        case 'create_task': {
          const dest = space(call.space);
          if (call.fromToday) {
            const notes = ws.thoughts.filter(r => r.spaceId === dest.clientId && r.ownerId === dest.ownerId &&
              new Date(r.createdAt - offset * 60000).toISOString().slice(0, 10) === today);
            checkSize(notes.length);
            for (const note of notes) steps.push({
              ...base(name, dest, 'todo', label(note)), dueDate: call.dueDate,
              source: { owner: note.ownerId, spaceId: note.spaceId, id: note.clientId, hash: await fingerprint(note) },
            });
          } else steps.push({ ...base(name, dest, 'todo', call.title!), dueDate: call.dueDate });
          break;
        }
        case 'update_task': {
          const task = single(call.task, call.space, 'task');
          steps.push({ ...await existing(name, task), title: call.title, done: call.done, dueDate: call.dueDate });
          break;
        }
        case 'create_thought':
          steps.push({ ...base(name, space(call.space), 'thought', call.text.slice(0, 100)), text: call.text, tags: call.tags });
          break;
        case 'add_checklist_items': {
          const target = call.newTitle ? base(name, space(call.space), 'thought', call.newTitle)
            : await existing(name, single(call.checklist!, call.space ?? '@current', 'checklist'));
          steps.push({ ...target, items: call.items });
          break;
        }
        case 'create_board_card': {
          const dest = space(call.board);
          if (call.checklist) {
            const list = single(call.checklist, '@current', 'checklist');
            const checks = parseNote(body(list)).filter(b => b.kind === 'check' && b.text.trim());
            checkSize(checks.length);
            if (!list.ownerId) fail('missing');
            const source = { owner: list.ownerId, spaceId: list.spaceId, id: list.clientId, hash: await fingerprint(list) };
            for (const row of checks) steps.push({ ...base(name, dest, 'canvas_item', row.text), source });
          } else {
            if (call.summarize) {
              if (summary !== undefined) fail('which');
              search(call.summarize);
              if (!context.length) fail('missing');
              summary = steps.length;
            }
            steps.push({ ...base(name, dest, 'canvas_item', call.title ?? call.summarize!), text: call.note });
          }
          break;
        }
        case 'move_items':
        case 'add_tags':
        case 'remove_tags': {
          const found = find(call.query, call.space, call.kind, call.limit);
          checkSize(found.length);
          for (const row of found) {
            const s = await existing(name, row);
            if (call.name === 'move_items') {
              const dest = space(call.targetSpace);
              if (s.owner !== userId || dest.ownerId !== userId || s.spaceId === dest.clientId) fail('space');
              if ('kind' in row && ['todo_list', 'note_ref'].includes(row.kind)) fail('invalid');
              steps.push({ ...s, from: s.spaceId, fromName: s.space, spaceId: dest.clientId,
                space: dest.name, shared: isShared(dest.clientId) });
            } else {
              if ('done' in row) fail('invalid');
              const old = row.tags ?? [];
              const tags = call.tags.filter(t => old.includes(t) === (name === 'remove_tags'));
              if (name === 'add_tags' && old.length + tags.length > 20) fail('size');
              if (tags.length) steps.push({ ...s, tags });
            }
          }
          break;
        }
        case 'start_recall':
        case 'add_to_recall': {
          if (calls.length !== 1) fail('which');
          const source = call.space ? space(call.space) : undefined;
          if (source && source.ownerId !== userId) fail('recall');
          if (call.name === 'start_recall') {
            review = { spaceId: source?.clientId, topic: call.topic };
            const due = await ctx.runQuery(api.recall.getRecallSession, { sessionToken: args.sessionToken, today, ...review });
            if (due.cards.length) {
              reads.push({ tool: name, itemIds: due.cards.map(c => c.sourceId) });
              break;
            }
            if (due.reviewedToday >= due.dailyCap) fail('recall');
          }
          const row = call.name === 'add_to_recall' ? single(call.item, call.space)
            : find(call.topic ?? '*', call.space).find(r => !isShared(r.spaceId) && (!('addedByUserId' in r) || r.addedByUserId === userId));
          if (!row || isShared(row.spaceId) || row.ownerId !== userId) fail('recall');
          steps.push(await existing('add_to_recall', row));
          review = undefined;
          break;
        }
        case 'connect_notes': {
          const a = single(call.first, undefined, 'thought');
          const b = single(call.second, undefined, 'thought');
          const recaps = await ctx.db.query('aiRecaps').withIndex('by_ownerId', q => q.eq('ownerId', userId)).order('desc').take(10);
          const pair = recaps.flatMap(r => r.suggestions.map(t => ({ r, t }))).find(({t}) =>
            t.status === 'pending' && [a.clientId, b.clientId].includes(t.fromId) && [a.clientId, b.clientId].includes(t.toId) && t.fromId !== t.toId);
          if (!pair) fail('missing');
          const [first, second] = pair.t.fromId === a.clientId ? [a,b] : [b,a];
          steps.push({ ...await existing(name, first), second: second.clientId, secondLabel: label(second),
            secondSpace: second.spaceId, suggestion: pair.t.id, recap: pair.r._id, previous: await fingerprint(second) });
          break;
        }
      }
    }
    if (steps.length) {
      checkSize(steps.reduce((n,s) => n + (s.items?.length ?? 1), 0));
      if (new Set(steps.map(s => s.id)).size !== steps.length) fail('which');
    } else if (!links.length && !review) fail('missing');
    if (reads.length) {
      const now = Date.now();
      await ctx.db.insert('bearBatches', { ownerId: userId, createdAt: now, executedAt: now, status: 'read', reads, steps: [] });
    }
    return { steps, context, links, review, summary };
  },
});

export const stage = internalMutation({
  args: { sessionToken, steps: v.array(step) },
  handler: async (ctx, { sessionToken, steps }) => {
    const user = await access(ctx, sessionToken, steps.some(s => s.tool === 'add_to_recall'));
    checkSize(weight(steps));
    const id = await ctx.db.insert('bearBatches', { ownerId: user.userId, createdAt: Date.now(), status: 'pending', steps });
    return { id, steps: steps.map(preview) };
  },
});

async function loadRow(ctx: MutationCtx, s: Step) {
  const table = s.kind === 'thought' ? 'thoughts' : s.kind === 'todo' ? 'todos' : 'canvasItems';
  return ctx.db.query(table).withIndex('by_owner_clientId', q =>
    q.eq('ownerId', s.owner).eq('clientId', s.id)).unique();
}

async function verifySpace(ctx: MutationCtx, userId: string, s: Step, undo: boolean) {
  if (!undo && s.source) {
    const src = s.source;
    const rights = await resolveWritableSpaceOwner(ctx, userId, src.spaceId);
    if (rights?.spaceOwnerId !== src.owner) fail('changed');
    const note = await ctx.db.query('thoughts').withIndex('by_owner_clientId', q =>
      q.eq('ownerId', src.owner).eq('clientId', src.id)).unique();
    if (!note || note.spaceId !== src.spaceId || await fingerprint(note) !== src.hash) fail('changed');
  }
  for (const id of [s.spaceId, s.from]) {
    if (!id) continue;
    const rights = await resolveWritableSpaceOwner(ctx, userId, id);
    if (rights?.spaceOwnerId !== s.owner || (s.from && s.owner !== userId)) fail('changed');
    const place = await ctx.db.query('spaces').withIndex('by_owner_clientId', q =>
      q.eq('ownerId', s.owner).eq('clientId', id)).unique();
    if (!place || (!undo && place.name !== (id === s.from ? s.fromName : s.space))) fail('changed');
    if (s.owner === userId && (!s.shared || s.tool === 'add_to_recall') && id === s.spaceId && !undo) {
      const member = await ctx.db.query('spaceMembers').withIndex('by_owner_space', q =>
        q.eq('spaceOwnerId', s.owner).eq('spaceClientId', id)).first();
      if (member) fail('changed');
    }
  }
}

async function recallChange(ctx: MutationCtx, s: Step, day: string, undo: boolean) {
  if (s.kind === 'todo' || !s.questions?.length || !s.sourceHash) fail('recall');
  const kind = s.kind;
  const list = () => ctx.db.query('recallCards').withIndex('by_owner_source', q =>
    q.eq('ownerId', s.owner).eq('sourceType', kind).eq('sourceId', s.id)).collect();
  const current = await list();
  if (undo) {
    const created = current.filter(c => s.cardIds?.includes(c._id));
    if (created.length !== s.questions.length || s.previous !== await fingerprint(created)) fail('changed');
    for (const card of created) await ctx.db.delete('recallCards', card._id);
    return;
  }
  if (current.some(c => c.sourceHash === s.sourceHash && c.status !== 'stale')) fail('changed');
  const active = await ctx.db.query('recallCards').withIndex('by_owner_status_due', q =>
    q.eq('ownerId', s.owner).eq('status', 'active')).take(RECALL_MAX_ACTIVE_CARDS);
  if (active.length + s.questions.length > RECALL_MAX_ACTIVE_CARDS) fail('recall');
  const saved = await ctx.runMutation(internal.recall.saveRecallCards, {
    ownerId: s.owner, today: day, preserveStale: true,
    sources: [{ sourceId: s.id, sourceType: kind, spaceId: s.spaceId, hash: s.sourceHash }],
    cards: s.questions.map(q => ({ ...q, sourceIndex: 0 })),
  });
  if (saved.created !== s.questions.length) fail('changed');
  const created = (await list()).filter(c => !current.some(old => old._id === c._id));
  s.cardIds = created.map(c => c._id);
  s.previous = await fingerprint(created);
}

async function connectionChange(ctx: MutationCtx, s: Step, token: string, undo: boolean, max: number | null) {
  if (!s.recap || !s.suggestion || !s.second) fail('changed');
  const recap = await ctx.db.get('aiRecaps', s.recap);
  const target = recap?.suggestions.find(t => t.id === s.suggestion);
  if (!recap || recap.ownerId !== s.owner || target?.fromId !== s.id || target.toId !== s.second ||
      target.status !== (undo ? 'connected' : 'pending')) fail('changed');
  if (await fingerprint(await loadRow(ctx, { ...s, id: s.second })) !== s.previous) fail('changed');
  const connections = await ctx.db.query('connections').withIndex('by_ownerId', q => q.eq('ownerId', s.owner)).collect();
  const duplicate = connections.find(c => (c.fromId === s.id && c.toId === s.second) ||
    (c.toId === s.id && c.fromId === s.second));
  if (undo) {
    if (!duplicate || s.connection !== duplicate._id) fail('changed');
    await ctx.db.delete('connections', duplicate._id);
    await ctx.db.patch('aiRecaps', recap._id, {
      suggestions: recap.suggestions.map(t => t.id === s.suggestion ? { ...t, status: 'pending' as const } : t),
    });
    return;
  }
  if (duplicate || (max !== null && connections.length >= max)) fail('changed');
  await ctx.runMutation(api.aiRecap.respondToSuggestion, {
    sessionToken: token, decision: 'connect', recapId: recap._id, suggestionId: target.id,
  });
  const created = await ctx.db.query('connections').withIndex('by_owner_fromId', q =>
    q.eq('ownerId', s.owner).eq('fromId', s.id)).collect();
  s.connection = created.find(c => c.toId === s.second)?._id;
  if (!s.connection) fail('changed');
}

async function create(ctx: MutationCtx, s: Step, token: string) {
  const args = { sessionToken: token, id: s.id, spaceId: s.spaceId };
  if (s.kind === 'todo') {
    await ctx.runMutation(api.workspace.upsertTodo, {
      ...args, title: s.label, dueDate: s.dueDate, done: false, priority: 'medium', createdAt: Date.now(),
    });
  } else if (s.kind === 'canvas_item') {
    const cards = await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', q =>
      q.eq('ownerId', s.owner).eq('spaceId', s.spaceId)).collect();
    await ctx.runMutation(api.workspace.upsertCanvasItem, {
      ...args, ...freeSpot(cards, 320, 240), width: 320, height: 240, tone: 'paper', kind: 'ui_snippet',
      zIndex: cards.reduce((n,c) => Math.max(n, c.zIndex + 1), 1),
      title: s.label, content: s.text ?? '', tags: [], updatedAt: Date.now(),
    });
  } else {
    await ctx.runMutation(api.workspace.upsertThought, {
      ...args, title: s.items ? s.label : '', body: s.items ? checklist(s.items) : s.text!,
      tags: s.tags ?? [], pinned: false,
    });
  }
}

function checklist(items: string[]) { return items.map(t => '[ ] ' + t).join('\n'); }

// A later link or question belongs to a different operation. Never cascade through it.
async function undoCreate(ctx: MutationCtx, s: Step, row: Row) {
  const linked = await ctx.db.query('connections').withIndex('by_owner_fromId', q =>
    q.eq('ownerId', s.owner).eq('fromId', s.id)).first() ||
    await ctx.db.query('connections').withIndex('by_owner_toId', q =>
      q.eq('ownerId', s.owner).eq('toId', s.id)).first();
  if (linked) fail('changed');
  if (s.kind !== 'todo') {
    const kind = s.kind;
    if (await ctx.db.query('recallCards').withIndex('by_owner_source', q =>
      q.eq('ownerId', s.owner).eq('sourceType', kind).eq('sourceId', s.id)).first()) fail('changed');
  }
  await ctx.db.delete(row._id);
}

async function edit(ctx: MutationCtx, s: Step, row: Row, token: string, undo: boolean) {
  const spaceId = undo ? s.from ?? row.spaceId : s.spaceId;
  if ('done' in row) {
    const old: Pick<typeof row, 'title' | 'done' | 'dueDate'> = undo ? JSON.parse(s.previous!) : row;
    if (!undo) s.previous = JSON.stringify({ title: row.title, done: row.done, dueDate: row.dueDate });
    if (!['low', 'medium', 'high'].includes(row.priority)) fail('invalid');
    await ctx.runMutation(api.workspace.upsertTodo, {
      sessionToken: token, id: s.id, spaceId, priority: row.priority as 'low' | 'medium' | 'high',
      linkedNoteId: row.linkedNoteId, createdAt: row.createdAt,
      title: undo ? old.title : s.title ?? row.title, done: undo ? old.done : s.done ?? row.done,
      dueDate: undo ? old.dueDate : s.dueDate ?? row.dueDate,
    });
    return;
  }
  const patch: { updatedAt: number; spaceId: string; tags?: string[]; body?: string } = { updatedAt: Date.now(), spaceId };
  if (s.items && 'body' in row) {
    const suffix = '\n' + checklist(s.items);
    patch.body = undo ? row.body.slice(0, -suffix.length) : row.body + suffix;
    if (patch.body.length > 50000) fail('invalid');
  } else if (s.tags) {
    if (!undo) s.previous = JSON.stringify(row.tags ?? null);
    const old = row.tags ?? [];
    patch.tags = undo ? JSON.parse(s.previous!) ?? undefined :
      s.tool === 'add_tags' ? [...old, ...s.tags] : old.filter(t => !s.tags!.includes(t));
  }
  if (s.kind === 'todo') fail('invalid');
  await patchWorkspaceNote(ctx, row, patch);
  if (s.items) await markRecallSourceEdited(ctx, s.owner, s.kind, s.id, true);
}

// No executable arguments, model text or user ID cross the confirmation boundary.
export const decide = mutation({
  args: { sessionToken, today, batchId: v.id('bearBatches'),
    decision: v.union(v.literal('confirm'), v.literal('cancel'), v.literal('undo')) },
  handler: async (ctx, { sessionToken, today, batchId, decision }): Promise<string> => {
    const user = await access(ctx, sessionToken);
    const batch = await ctx.db.get('bearBatches', batchId);
    if (!batch || batch.ownerId !== user.userId) fail('changed');
    const undo = decision === 'undo';
    if (batch.status === 'read') fail('changed');
    const status = nextState(batch.status, decision);
    if (batch.status === status) return status;
    if (decision === 'cancel') {
      await ctx.db.patch('bearBatches', batchId, { status, steps: [] });
      return status;
    }
    if (!isPlausibleLocalDay(today, Date.now())) fail('date');
    const plan = await resolveEffectivePlanForUser(ctx, user);
    const steps = batch.steps;
    checkSize(weight(steps));
    if (!undo && plan.slug === 'free') {
      for (let n = 0; n < weight(steps); n++) {
        await enforceRateLimit(ctx, 'bear:daily:' + user.userId, 20, DAY, 'bear_daily');
      }
    }
    for (const s of steps) {
      if (!undo && s.dueDate && s.dueDate < today) fail('date');
      await verifySpace(ctx, user.userId, s, undo);
      const row = await loadRow(ctx, s);
      const expected = undo ? s.after : s.before;
      if (row ? (row.spaceId !== (undo ? s.spaceId : s.from ?? s.spaceId) || await fingerprint(row) !== expected) : !!expected) fail('changed');
      if (!row) {
        if (undo) fail('changed');
        await create(ctx, s, sessionToken);
      } else {
        if (!('done' in row && s.before)) await enforceWorkspaceWriteLimit(ctx, user);
        if (!s.before) await undoCreate(ctx, s, row);
        else if (s.tool === 'add_to_recall') {
          await access(ctx, sessionToken, true);
          await recallChange(ctx, s, today, undo);
        } else if (s.tool === 'connect_notes') {
          await connectionChange(ctx, s, sessionToken, undo, plan.limits.maxConnections);
        } else await edit(ctx, s, row, sessionToken, undo);
      }
      if (!undo) s.after = await fingerprint(await loadRow(ctx, s));
    }
    await ctx.db.patch('bearBatches', batchId, {
      status, steps, ...(undo ? { undoneAt: Date.now() } : { executedAt: Date.now() }),
    });
    return status;
  },
});

function weight(steps: Step[]) {
  return steps.reduce((n,s) => n + (s.items?.length ?? s.questions?.length ?? 1), 0);
}

export const undoHistory = query({
  args: { sessionToken },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const flags = await readAiFeatureFlags(ctx);
    if (!flags.master || !flags.chat || !isBearAiOn(await ctx.db.get('users', user.userDocId))) return [];
    const rows = await ctx.db.query('bearBatches').withIndex('by_owner_status', q =>
      q.eq('ownerId', user.userId).eq('status', 'done')).order('desc').take(40);
    const memberships = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', q =>
      q.eq('memberUserId', user.userId)).collect();
    return rows.filter(b => b.steps.every(s => s.owner === user.userId ||
      memberships.some(m => m.spaceOwnerId === s.owner && m.spaceClientId === s.spaceId)))
      .map(b => ({ id: b._id, steps: b.steps.map(preview) }));
  },
});

export const expire = internalMutation({
  args: {},
  handler: async ctx => {
    const old = await ctx.db.query('bearBatches').withIndex('by_time', q => q.lt('createdAt', Date.now() - 35 * DAY)).take(50);
    for (const row of old) await ctx.db.delete('bearBatches', row._id);
  },
});

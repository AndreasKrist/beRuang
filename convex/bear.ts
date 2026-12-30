import { v } from 'convex/values';
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { requireSessionUser } from './auth';
import { readAiFeatureFlags } from './aiRecap';
import { isBearAiOn, selectPrivateThoughtsForRecap, stripInternalIdsFromText } from './aiRecapHelpers';
import { looksLikeCode } from './aiGuard';
import { enforceRateLimit } from './rateLimit';
import { resolveEffectivePlanForUser } from './plansHelper';
import {
  canvasRecallText,
  hashRecallText,
  isPlausibleLocalDay,
  RECALL_MAX_ACTIVE_CARDS,
  RECALL_NOTES_PER_BATCH,
  thoughtRecallText,
} from './recallHelpers';
import { repeatFrom } from '../src/utils/repeat';
import { enforceWorkspaceWriteLimit, patchWorkspaceNote, readWorkspaceRows, resolveWritableSpaceOwner } from './workspace';
import {
  checkedText,
  checkSize,
  fail,
  langValidator,
  nextState,
  preview,
  step,
  tool,
  validateTool,
  type BearResult,
  type Language,
  type Step,
} from './bearTools';
import {
  detectMultiplicity,
  extractFallbackTopicFromMessage,
  extractQuotedTitles,
  findTaskToSchedule,
  formatClarifyingQuestion,
  formatNotFoundMessage,
  isExplicitWildcardRequest,
  resolveCandidates,
  resolveChecklistCandidates,
  resolveSpaceMatch,
  stripWikiLinks,
  type MatchableItem,
  type Multiplicity,
} from './bearMatching';
import { markRecallSourceEdited } from './recall';
import { parseNote } from '../src/utils/noteBlocks';
import { plainTitle } from '../src/utils/plainTitle';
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
const label = (row: Row) =>
  stripWikiLinks(
    stripInternalIdsFromText(
      plainTitle(row.title) ||
      plainTitle(body(row).trim().split('\n')[0]) ||
      ('passage' in row && row.passage) ||
      ('sourceAuthor' in row && row.sourceAuthor) ||
      ''
    )
  ).slice(0, 140);
const timestamp = (row: Row) => 'createdAt' in row ? row.createdAt : row.updatedAt;

interface RowMatchItem extends MatchableItem {
  row: Row;
}

export interface ResolveResult {
  steps: Step[];
  context: string[];
  links: NonNullable<BearResult['links']>;
  review?: BearResult['review'];
  summary?: number;
  clarify?: string;
  error?: string;
  errorDetail?: string;
}

function extractBulletItems(text: string): string[] {
  return (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*[-*•]\s+(.+)$/)?.[1]?.trim() ?? '')
    .filter(Boolean);
}

export const resolve = internalMutation({
  args: {
    sessionToken,
    today,
    calls: v.array(tool),
    current: v.optional(v.string()),
    selected: v.optional(v.string()),
    message: v.optional(v.string()),
    language: v.optional(langValidator),
    offset: v.number(),
  },
  handler: async (ctx, args): Promise<ResolveResult> => {
    const { calls, current, selected, today, offset, message } = args;
    const lang: Language = args.language ?? 'en';
    const { userId } = await access(ctx, args.sessionToken, calls.some(c => c.name.includes('recall')));
    if (!isPlausibleLocalDay(today, Date.now()) || !Number.isInteger(offset) || Math.abs(offset) > 840) fail('date');
    checkSize(calls.length);
    const ws = await readWorkspaceRows(ctx, userId);
    const shared = new Set((await ctx.db.query('spaceMembers').withIndex('by_owner_space', q =>
      q.eq('spaceOwnerId', userId)).collect()).map(m => m.spaceClientId));
    const isShared = (id: string) => shared.has(id) || ws.sharedSpaceIds.has(id);
    const spaceById = new Map(ws.spaces.map(s => [s.clientId, s]));
    const byId = (id: string) => {
      const found = spaceById.get(id);
      if (!found) fail('space');
      return found;
    };

    const emptyReturn = (extra: { clarify?: string; error?: string; errorDetail?: string }) => ({
      steps: [] as Step[],
      context: [] as string[],
      links: [] as NonNullable<BearResult['links']>,
      review: undefined as BearResult['review'],
      summary: undefined as number | undefined,
      ...extra,
    });

    function pickSpace(name?: string): { ok: true; space: Doc<'spaces'> } | { ok: false; clarify?: string; error?: string; errorDetail?: string } {
      const res = resolveSpaceMatch(ws.spaces, name, current);
      if (res.status === 'ok') return { ok: true, space: res.space };
      if (res.status === 'ambiguous') {
        return {
          ok: false,
          clarify: formatClarifyingQuestion('space', res.spaces.map(s => ({ label: s.name })), lang),
        };
      }
      return {
        ok: false,
        error: 'space',
        errorDetail: formatNotFoundMessage('space', name, lang),
      };
    }

    const rows: Row[] = [...ws.thoughts, ...ws.canvasItems, ...ws.todos];
    const toMatchable = (r: Row): RowMatchItem => ({
      id: r.clientId,
      spaceId: r.spaceId,
      spaceName: spaceById.get(r.spaceId)?.name,
      title: r.title,
      body: body(r),
      passage: 'body' in r ? r.passage : undefined,
      sourceTitle: 'body' in r ? r.sourceTitle : undefined,
      sourceAuthor: 'body' in r ? r.sourceAuthor : undefined,
      tags: 'tags' in r ? r.tags : undefined,
      timestamp: timestamp(r),
      row: r,
    });

    function filterPool(
      sourceSpace: Doc<'spaces'> | null,
      kind?: string,
      includeAllAccessible = false,
      allowBulletChecklist = false
    ): RowMatchItem[] {
      return rows
        .filter(r => {
          if (sourceSpace && sourceSpace.clientId !== r.spaceId) return false;
          if (!sourceSpace && !includeAllAccessible && r.ownerId !== userId) return false;
          if (kind === 'task' ? !('done' in r) : 'done' in r) return false;
          if (kind === 'card' && !('content' in r)) return false;
          if (kind === 'thought' && !('body' in r)) return false;
          if (kind === 'checklist') {
            if (!('body' in r)) return false;
            const blocks = parseNote(r.body);
            const hasCheck = blocks.some(b => b.kind === 'check');
            if (!hasCheck && !(allowBulletChecklist && extractBulletItems(r.body).length > 0)) return false;
          }
          return true;
        })
        .map(toMatchable);
    }

    function effectiveQuery(rawQuery: string, limit?: number): string {
      if (rawQuery.trim() === '*' && limit === undefined && message && !isExplicitWildcardRequest(message)) {
        const extracted = extractFallbackTopicFromMessage(message);
        if (extracted) return extracted;
      }
      return rawQuery;
    }

    function selectRows(
      rawQuery: string,
      opts: {
        source?: string;
        kind?: string;
        mode: Multiplicity;
        limit?: number;
        entity: 'item' | 'note' | 'checklist' | 'task';
        fallbackAllSpaces?: boolean;
        openFirst?: boolean;
      }
    ):
      | { ok: true; items: Row[] }
      | { ok: false; clarify?: string; error?: string; errorDetail?: string } {
      let place: Doc<'spaces'> | null = null;
      if (opts.source) {
        const sp = pickSpace(opts.source);
        if (!sp.ok) return sp;
        place = sp.space;
      }
      const query = effectiveQuery(rawQuery, opts.limit);
      const quotedTitles = extractQuotedTitles(message);
      const runMatch = (items: RowMatchItem[]) =>
        opts.kind === 'checklist' && opts.mode === 'one'
          ? resolveChecklistCandidates(items, query, {
              selectedId: selected,
              preferredSpaceId: current,
              quotedTitles,
            })
          : resolveCandidates(items, query, {
              mode: opts.mode,
              limit: opts.limit,
              selectedId: selected,
              preferredSpaceId: current,
              quotedTitles,
              preferExactTitle: opts.mode === 'one',
            });

      let pool = filterPool(place, opts.kind);
      // A finished task with the same name is rarely the one that gets a new date.
      let resolved = runMatch(opts.openFirst ? pool.filter(i => 'done' in i.row && !i.row.done) : pool);
      if (opts.openFirst && resolved.status === 'none') resolved = runMatch(pool);

      // For checklists (or named single items), if nothing matched in current space, search all accessible spaces
      if (resolved.status === 'none' && opts.fallbackAllSpaces && place) {
        pool = filterPool(null, opts.kind, true);
        resolved = runMatch(pool);
      }

      // If still no checkbox checklist matched, allow bulleted lists whose title/items/tags match
      if (resolved.status === 'none' && opts.kind === 'checklist') {
        const bulletPool = filterPool(opts.fallbackAllSpaces ? null : place, 'checklist', !!opts.fallbackAllSpaces, true);
        resolved = runMatch(bulletPool);
      }

      if (resolved.status === 'ok') {
        return { ok: true, items: resolved.items.map(i => i.row) };
      }
      if (resolved.status === 'ambiguous') {
        return {
          ok: false,
          clarify: formatClarifyingQuestion(
            opts.entity,
            resolved.candidates.map(c => ({ label: label(c.item.row), space: c.item.spaceName })),
            lang
          ),
        };
      }
      return {
        ok: false,
        error: 'missing',
        errorDetail: formatNotFoundMessage(opts.entity, query === '*' ? undefined : query, lang),
      };
    }

    const steps: Step[] = [];
    const links: NonNullable<BearResult['links']> = [];
    let context: string[] = [];
    let review: BearResult['review'];
    let summary: number | undefined;
    let searchTerm: string | undefined;
    const reads: { tool: string; itemIds: string[] }[] = [];

    function runSearch(query: string, source?: string, kind?: string, limit = 12) {
      if (searchTerm === query && !source && !kind) return { ok: true as const };
      if (links.length) fail('which');
      searchTerm = !source && !kind ? query : undefined;
      const found = selectRows(query, {
        source,
        kind,
        mode: 'many',
        limit,
        entity: kind === 'checklist' ? 'checklist' : kind === 'task' ? 'task' : 'note',
      });
      if (!found.ok) return found;
      reads.push({ tool: 'search_notes', itemIds: found.items.map(r => r.clientId) });
      for (const row of found.items) {
        links.push({ kind: kindOf(row), id: row.clientId, spaceId: row.spaceId, label: label(row) });
      }
      // The provider never sees a collaborator's text, photos, task data or link metadata.
      const own = found.items.filter(r => r.ownerId === userId && !isShared(r.spaceId));
      context = selectPrivateThoughtsForRecap(own.filter((r): r is Doc<'thoughts'> | Doc<'canvasItems'> => !('done' in r)).map(r => ({
        id: r.clientId, spaceId: r.spaceId, title: r.title, body: body(r),
        passage: 'body' in r ? r.passage : undefined, tags: r.tags ?? [],
        createdAt: timestamp(r), updatedAt: r.updatedAt,
        addedByUserId: 'body' in r ? r.addedByUserId : undefined,
      })), userId, 12).map(t => [t.title, t.text, ...t.tags].join(' '));
      return { ok: true as const };
    }

    function base(toolName: string, dest: Doc<'spaces'>, kind: Step['kind'], name: string): Step {
      if (!dest.ownerId) fail('space');
      const prefix = kind === 'canvas_item' ? 'ci' : kind === 'thought' ? 'th' : 'todo';
      const random = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
      const cleanName = stripWikiLinks(name).trim() || (lang === 'id' ? 'Tanpa judul' : 'Untitled');
      return {
        tool: toolName, kind, id: [prefix, Date.now().toString(36), random].join('-'),
        owner: dest.ownerId, spaceId: dest.clientId, space: dest.name, shared: isShared(dest.clientId),
        label: checkedText(cleanName),
      };
    }

    async function existing(name: string, row: Row) {
      const s = base(name, byId(row.spaceId), kindOf(row), label(row));
      if (row.ownerId !== s.owner || !row.clientId || row.clientId.length > 64) fail('invalid');
      return { ...s, id: row.clientId, before: await fingerprint(row) };
    }

    for (const call of calls) {
      validateTool(call, today);
      const name = call.name;
      switch (call.name) {
        case 'search_notes': {
          const res = runSearch(call.query, call.space, call.kind, call.limit);
          if (!res.ok) return emptyReturn(res);
          break;
        }
        case 'create_task': {
          const sp = pickSpace(call.space);
          if (!sp.ok) return emptyReturn(sp);
          const dest = sp.space;
          if (call.fromToday) {
            const notes = ws.thoughts.filter(r => r.spaceId === dest.clientId && r.ownerId === dest.ownerId &&
              new Date(r.createdAt - offset * 60000).toISOString().slice(0, 10) === today);
            if (!notes.length) {
              return emptyReturn({
                error: 'missing',
                errorDetail: lang === 'id'
                  ? `Belum ada catatan yang dibuat hari ini di ruang "${dest.name}".`
                  : `You haven't created any notes today in "${dest.name}".`,
              });
            }
            checkSize(notes.length);
            for (const note of notes) steps.push({
              ...base(name, dest, 'todo', label(note)), dueDate: call.dueDate, dueTime: call.dueTime, repeat: call.repeat,
              source: { owner: note.ownerId, spaceId: note.spaceId, id: note.clientId, hash: await fingerprint(note) },
            });
          } else {
            if (call.dueDate) {
              const planned = new Set(steps.map(s => s.id));
              const open = filterPool(call.space ? dest : null, 'task', true)
                .filter(i => 'done' in i.row && !i.row.done && !planned.has(i.id));
              const match = findTaskToSchedule(open, call.title!, message, { selectedId: selected, preferredSpaceId: current });
              if (match.status === 'ambiguous') {
                return emptyReturn({
                  clarify: formatClarifyingQuestion(
                    'task', match.candidates.map(c => ({ label: label(c.item.row), space: c.item.spaceName })), lang
                  ),
                });
              }
              if (match.status === 'ok') {
                steps.push({ ...await existing('update_task', match.items[0].row), dueDate: call.dueDate, dueTime: call.dueTime, repeat: call.repeat });
                break;
              }
            }
            steps.push({ ...base(name, dest, 'todo', call.title!), dueDate: call.dueDate, dueTime: call.dueTime, repeat: call.repeat });
          }
          break;
        }
        case 'update_task': {
          const found = selectRows(call.task, {
            source: call.space, kind: 'task', mode: 'one', entity: 'task', fallbackAllSpaces: !call.space,
            openFirst: call.done !== false,
          });
          if (!found.ok) return emptyReturn(found);
          steps.push({ ...await existing(name, found.items[0]), title: call.title, done: call.done, dueDate: call.dueDate, dueTime: call.dueTime, repeat: call.repeat });
          break;
        }
        case 'create_thought': {
          const sp = pickSpace(call.space);
          if (!sp.ok) return emptyReturn(sp);
          steps.push({ ...base(name, sp.space, 'thought', call.text.slice(0, 100)), text: call.text, tags: call.tags });
          break;
        }
        case 'add_checklist_items': {
          if (call.newTitle) {
            const sp = pickSpace(call.space);
            if (!sp.ok) return emptyReturn(sp);
            steps.push({ ...base(name, sp.space, 'thought', call.newTitle), items: call.items });
          } else {
            const found = selectRows(call.checklist!, {
              source: call.space ?? '@current', kind: 'checklist', mode: 'one', entity: 'checklist',
              fallbackAllSpaces: !call.space,
            });
            if (!found.ok) return emptyReturn(found);
            steps.push({ ...await existing(name, found.items[0]), items: call.items });
          }
          break;
        }
        case 'create_board_card': {
          let sp = pickSpace(call.board);
          if (!sp.ok && call.checklist && call.board) {
            // If the provider mistakenly put the checklist title or generic card wording into `board`, fall back to current space.
            const fallback = pickSpace('@current');
            if (fallback.ok) sp = fallback;
          }
          if (!sp.ok) return emptyReturn(sp);
          const dest = sp.space;
          if (call.checklist) {
            const found = selectRows(call.checklist, {
              source: '@current', kind: 'checklist', mode: 'one', entity: 'checklist', fallbackAllSpaces: true,
            });
            if (!found.ok) return emptyReturn(found);
            const list = found.items[0];
            const blocks = parseNote(body(list));
            const checks = blocks.filter(b => b.kind === 'check' && b.text.trim()).map(b => b.text.trim());
            const rowsToConvert = checks.length ? checks : extractBulletItems(body(list));
            if (!rowsToConvert.length) {
              return emptyReturn({
                error: 'missing',
                errorDetail: lang === 'id'
                  ? `Daftar "${label(list)}" belum memiliki item untuk diubah jadi kartu Papan.`
                  : `"${label(list)}" has no checklist items to turn into Board cards.`,
              });
            }
            checkSize(rowsToConvert.length);
            if (!list.ownerId) fail('missing');
            const source = { owner: list.ownerId, spaceId: list.spaceId, id: list.clientId, hash: await fingerprint(list) };
            for (const rowText of rowsToConvert) steps.push({ ...base(name, dest, 'canvas_item', rowText), source });
          } else {
            if (call.summarize) {
              if (summary !== undefined) fail('which');
              const res = runSearch(call.summarize);
              if (!res.ok) return emptyReturn(res);
              if (!context.length) {
                return emptyReturn({
                  error: 'missing',
                  errorDetail: formatNotFoundMessage('note', call.summarize, lang),
                });
              }
              summary = steps.length;
            }
            steps.push({ ...base(name, dest, 'canvas_item', call.title ?? call.summarize!), text: call.note });
          }
          break;
        }
        case 'move_items':
        case 'add_tags':
        case 'remove_tags': {
          const mode = detectMultiplicity(message, call.target, call.limit);
          const entity = call.kind === 'checklist' ? 'checklist' : call.kind === 'task' ? 'task' : call.kind === 'card' ? 'item' : 'note';
          const found = selectRows(call.query, {
            source: call.space, kind: call.kind, mode, limit: call.limit, entity,
          });
          if (!found.ok) return emptyReturn(found);
          checkSize(found.items.length);
          let dest: Doc<'spaces'> | null = null;
          if (call.name === 'move_items') {
            const sp = pickSpace(call.targetSpace);
            if (!sp.ok) return emptyReturn(sp);
            dest = sp.space;
            if (dest.ownerId !== userId) {
              return emptyReturn({
                error: 'no_access',
                errorDetail: lang === 'id'
                  ? 'Kamu tidak punya izin untuk memindahkan item ke ruang yang tidak kamu miliki.'
                  : 'You can only move items into spaces you own.',
              });
            }
          }
          for (const row of found.items) {
            const s = await existing(name, row);
            if (call.name === 'move_items') {
              if (s.owner !== userId) {
                return emptyReturn({
                  error: 'no_access',
                  errorDetail: lang === 'id'
                    ? 'Kamu hanya bisa memindahkan item milikmu sendiri.'
                    : 'You don’t have permission to move someone else’s item.',
                });
              }
              if (s.spaceId === dest!.clientId) {
                return emptyReturn({
                  error: 'same_space',
                  errorDetail: lang === 'id'
                    ? `"${s.label}" sudah ada di ruang "${dest!.name}". Pilih ruang tujuan lain.`
                    : `"${s.label}" is already in "${dest!.name}". Pick a different space.`,
                });
              }
              if ('kind' in row && ['todo_list', 'note_ref'].includes(row.kind)) {
                return emptyReturn({
                  error: 'no_access',
                  errorDetail: lang === 'id'
                    ? 'Kartu cermin tidak bisa dipindahkan langsung antar ruang.'
                    : 'Mirror cards can’t be moved directly between spaces.',
                });
              }
              steps.push({
                ...s, from: s.spaceId, fromName: s.space, spaceId: dest!.clientId,
                space: dest!.name, shared: isShared(dest!.clientId),
              });
            } else {
              if ('done' in row) fail('invalid');
              const old = row.tags ?? [];
              const nextTags = call.tags.filter(t => old.includes(t) === (name === 'remove_tags'));
              if (name === 'add_tags' && old.length + nextTags.length > 20) fail('size');
              if (nextTags.length) steps.push({ ...s, tags: nextTags });
            }
          }
          if ((call.name === 'add_tags' || call.name === 'remove_tags') && !steps.length) {
            return emptyReturn({
              error: 'missing',
              errorDetail: call.name === 'add_tags'
                ? (lang === 'id' ? 'Catatan yang cocok sudah memiliki tag tersebut.' : 'Those matching notes already have those tags.')
                : (lang === 'id' ? 'Catatan yang cocok tidak memiliki tag tersebut.' : 'None of the matching notes have those tags.'),
            });
          }
          break;
        }
        case 'start_recall':
        case 'add_to_recall': {
          if (calls.length !== 1) fail('which');
          let source: Doc<'spaces'> | undefined;
          if (call.space) {
            const sp = pickSpace(call.space);
            if (!sp.ok) return emptyReturn(sp);
            source = sp.space;
          }
          if (source && source.ownerId !== userId) {
            return emptyReturn({
              error: 'no_access',
              errorDetail: lang === 'id'
                ? 'Ingat lagi hanya tersedia untuk ruang pribadimu.'
                : 'Recall is only available for your own private spaces.',
            });
          }
          if (call.name === 'start_recall') {
            review = { spaceId: source?.clientId, topic: call.topic };
            const due: { cards: Array<{ sourceId: string }>; reviewedToday: number; dailyCap: number } = await ctx.runQuery(api.recall.getRecallSession, {
              sessionToken: args.sessionToken, today, ...review,
            });
            if (due.cards.length) {
              reads.push({ tool: name, itemIds: due.cards.map(c => c.sourceId) });
              break;
            }
            if (due.reviewedToday >= due.dailyCap) {
              return emptyReturn({
                error: 'limit',
                errorDetail: lang === 'id'
                  ? `Batas harian Ingat lagi (${due.dailyCap} pertanyaan) sudah tercapai hari ini.`
                  : `You've reached today's Recall limit (${due.dailyCap} questions).`,
              });
            }
            // No due questions for this topic: look for matching private notes to generate questions from
            const found = selectRows(call.topic ?? '*', {
              source: call.space,
              mode: 'many',
              limit: 20,
              entity: 'note',
            });
            if (!found.ok) return emptyReturn(found);
            const privateRows = found.items.filter(
              (r): r is Doc<'thoughts'> | Doc<'canvasItems'> =>
                !('done' in r) &&
                !isShared(r.spaceId) &&
                r.ownerId === userId &&
                (!('addedByUserId' in r) || r.addedByUserId === userId)
            );
            if (!privateRows.length) {
              return emptyReturn({
                error: 'no_access',
                errorDetail: lang === 'id'
                  ? 'Catatan yang cocok berada di ruang bersama. Ingat lagi hanya memakai catatan pribadimu.'
                  : 'Matching notes are in a shared space. Recall only uses your private notes.',
              });
            }
            const existingCards = await ctx.db
              .query('recallCards')
              .withIndex('by_owner_status_due', q => q.eq('ownerId', userId))
              .collect();
            const covered = new Set(
              existingCards
                .filter(c => c.status !== 'stale')
                .map(c => `${c.sourceType}:${c.sourceId}:${c.sourceHash}`)
            );
            const eligible: Array<Doc<'thoughts'> | Doc<'canvasItems'>> = [];
            let nextUpcomingDue: string | null = null;
            for (const r of privateRows) {
              const sType = 'body' in r ? 'thought' : 'canvas_item';
              const text = 'body' in r
                ? thoughtRecallText({ id: r.clientId, ...r, title: r.title ?? undefined })
                : canvasRecallText({ id: r.clientId, spaceId: r.spaceId, kind: r.kind, title: r.title, content: r.content, metaJson: r.metaJson, updatedAt: r.updatedAt });
              if (!text || looksLikeCode(text)) continue;
              const h = hashRecallText(text);
              if (covered.has(`${sType}:${r.clientId}:${h}`)) {
                const active = existingCards.find(
                  c => c.status === 'active' && c.sourceType === sType && c.sourceId === r.clientId && c.sourceHash === h
                );
                if (active && (!nextUpcomingDue || active.dueDay < nextUpcomingDue)) {
                  nextUpcomingDue = active.dueDay;
                }
                continue;
              }
              eligible.push(r);
              if (eligible.length >= RECALL_NOTES_PER_BATCH) break;
            }
            if (!eligible.length) {
              if (nextUpcomingDue) {
                return emptyReturn({
                  error: 'recall',
                  errorDetail: lang === 'id'
                    ? `Pertanyaan tentang "${call.topic ?? ''}" sudah dibuat dan dijadwalkan lagi pada ${nextUpcomingDue}.`
                    : `You already reviewed "${call.topic ?? ''}" — next due on ${nextUpcomingDue}.`,
                });
              }
              return emptyReturn({
                error: 'recall',
                errorDetail: lang === 'id'
                  ? 'Catatan yang cocok masih terlalu singkat untuk dibuatkan pertanyaan Ingat lagi. Tambahkan sedikit detail dulu.'
                  : 'Matching notes are too short for Recall questions yet. Add a bit more detail first.',
              });
            }
            for (const row of eligible) {
              steps.push({ ...await existing('add_to_recall', row), topic: call.topic });
            }
            review = undefined;
            break;
          } else {
            const found = selectRows(call.item, {
              source: call.space, mode: 'one', entity: 'note', fallbackAllSpaces: !call.space,
            });
            if (!found.ok) return emptyReturn(found);
            const row = found.items[0];
            if (isShared(row.spaceId) || row.ownerId !== userId) {
              return emptyReturn({
                error: 'no_access',
                errorDetail: lang === 'id'
                  ? 'Ingat lagi hanya bisa dibuat dari catatan pribadimu.'
                  : 'Recall questions can only be made from your own private notes.',
              });
            }
            steps.push(await existing('add_to_recall', row));
            review = undefined;
            break;
          }
        }
        case 'connect_notes': {
          const firstRes = selectRows(call.first, { mode: 'one', kind: 'thought', entity: 'note' });
          if (!firstRes.ok) return emptyReturn(firstRes);
          const secondRes = selectRows(call.second, { mode: 'one', kind: 'thought', entity: 'note' });
          if (!secondRes.ok) return emptyReturn(secondRes);
          const a = firstRes.items[0];
          const b = secondRes.items[0];
          const recaps = await ctx.db.query('aiRecaps').withIndex('by_ownerId', q => q.eq('ownerId', userId)).order('desc').take(10);
          const pair = recaps.flatMap(r => r.suggestions.map(t => ({ r, t }))).find(({ t }) =>
            t.status === 'pending' && [a.clientId, b.clientId].includes(t.fromId) && [a.clientId, b.clientId].includes(t.toId) && t.fromId !== t.toId);
          if (!pair) {
            return emptyReturn({
              error: 'missing',
              errorDetail: lang === 'id'
                ? 'Belum ada saran koneksi tertunda antara dua catatan tersebut.'
                : 'There is no pending suggested connection between those two notes.',
            });
          }
          const [first, second] = pair.t.fromId === a.clientId ? [a, b] : [b, a];
          steps.push({
            ...await existing(name, first), second: second.clientId, secondLabel: label(second),
            secondSpace: second.spaceId, suggestion: pair.t.id, recap: pair.r._id, previous: await fingerprint(second),
          });
          break;
        }
      }
    }
    if (steps.length) {
      checkSize(steps.reduce((n, s) => n + (s.items?.length ?? 1), 0));
      if (new Set(steps.map(s => s.id)).size !== steps.length) fail('which');
    } else if (!links.length && !review) fail('missing');
    if (reads.length) {
      const now = Date.now();
      await ctx.db.insert('bearBatches', { ownerId: userId, createdAt: now, executedAt: now, status: 'read', reads, steps: [] });
    }
    return { steps, context, links, review, summary, clarify: undefined, error: undefined, errorDetail: undefined };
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
      ...args, title: s.label, dueDate: s.dueDate, dueTime: s.dueTime, repeat: s.repeat, done: false, priority: 'medium', createdAt: Date.now(),
    });
  } else if (s.kind === 'canvas_item') {
    const cards = await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', q =>
      q.eq('ownerId', s.owner).eq('spaceId', s.spaceId)).collect();
    await ctx.runMutation(api.workspace.upsertCanvasItem, {
      ...args, ...freeSpot(cards, 320, 240), width: 320, height: 240, tone: 'paper', kind: 'ui_snippet',
      zIndex: cards.reduce((n, c) => Math.max(n, c.zIndex + 1), 1),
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

interface PreviousNoteState {
  updatedAt?: number;
  spaceId?: string;
  tags?: string[] | null;
  body?: string;
}

function parsePreviousNoteState(raw: string | undefined): PreviousNoteState {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    // Backwards-compatible with batches saved before updatedAt was recorded (tags array or null)
    if (parsed === null || Array.isArray(parsed)) {
      return { tags: parsed as string[] | null };
    }
    if (typeof parsed === 'object') return parsed as PreviousNoteState;
  } catch {
    // ignore
  }
  return {};
}

async function edit(ctx: MutationCtx, s: Step, row: Row, token: string, undo: boolean, today: string) {
  const spaceId = undo ? s.from ?? row.spaceId : s.spaceId;
  if ('done' in row) {
    const old: Pick<typeof row, 'title' | 'done' | 'dueDate' | 'dueTime' | 'repeat'> = undo ? JSON.parse(s.previous!) : row;
    if (!undo) s.previous = JSON.stringify({ title: row.title, done: row.done, dueDate: row.dueDate, dueTime: row.dueTime, repeat: row.repeat });
    const repeat = undo ? old.repeat : s.repeat === 'none' ? undefined : s.repeat ?? row.repeat;
    // A time or a repeat for a task without a day starts today.
    const dueDate = undo ? old.dueDate : s.dueDate ?? row.dueDate ?? (repeat ? repeatFrom(repeat, today) : s.dueTime ? today : undefined);
    if (!['low', 'medium', 'high'].includes(row.priority)) fail('invalid');
    await ctx.runMutation(api.workspace.upsertTodo, {
      sessionToken: token, id: s.id, spaceId, priority: row.priority as 'low' | 'medium' | 'high',
      linkedNoteId: row.linkedNoteId, createdAt: row.createdAt,
      title: undo ? old.title : s.title ?? row.title, done: undo ? old.done : s.done ?? row.done,
      dueDate, dueTime: undo ? old.dueTime : s.dueTime ?? row.dueTime, repeat, note: row.note, subtasks: row.subtasks, today,
    });
    return;
  }

  const prev = undo ? parsePreviousNoteState(s.previous) : null;
  if (!undo) {
    s.previous = JSON.stringify({
      updatedAt: row.updatedAt,
      spaceId: row.spaceId,
      tags: row.tags ?? null,
      ...('body' in row ? { body: row.body } : {}),
    });
  }

  // Restore exact previous updatedAt on Undo so note order returns to its exact prior position.
  const patch: { updatedAt: number; spaceId: string; tags?: string[]; body?: string } = {
    updatedAt: undo && typeof prev?.updatedAt === 'number' ? prev.updatedAt : Date.now(),
    spaceId: undo && prev?.spaceId ? prev.spaceId : spaceId,
  };

  if (s.items && 'body' in row) {
    const suffix = '\n' + checklist(s.items);
    patch.body = undo ? (prev?.body !== undefined ? prev.body : row.body.slice(0, -suffix.length)) : row.body + suffix;
    if (patch.body.length > 50000) fail('invalid');
  } else if (s.tags) {
    const old = row.tags ?? [];
    patch.tags = undo
      ? (prev?.tags ?? undefined)
      : s.tool === 'add_tags'
        ? [...old, ...s.tags]
        : old.filter(t => !s.tags!.includes(t));
  }
  if (s.kind === 'todo') fail('invalid');
  await patchWorkspaceNote(ctx, row, patch);
  if (s.items) await markRecallSourceEdited(ctx, s.owner, s.kind, s.id, true);
}

// No executable arguments, model text or user ID cross the confirmation boundary.
export const decide = mutation({
  args: {
    sessionToken, today, batchId: v.id('bearBatches'),
    decision: v.union(v.literal('confirm'), v.literal('cancel'), v.literal('undo')),
  },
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
    const stepWeight = weight(steps);
    checkSize(stepWeight);
    const dailyKey = 'bear:daily:' + user.userId;
    let dailyCharged: number | undefined;
    let dailyWindowResetAt: number | undefined;
    if (!undo && plan.limits.aiChangesPerDay !== null) {
      const cap = plan.limits.aiChangesPerDay;
      if (cap <= 0) fail('daily');
      for (let n = 0; n < stepWeight; n++) {
        await enforceRateLimit(ctx, dailyKey, cap, DAY, 'bear_daily');
      }
      const dailyRow = await ctx.db
        .query('rateLimits')
        .withIndex('by_key', (q) => q.eq('key', dailyKey))
        .first();
      if (dailyRow) {
        dailyCharged = stepWeight;
        dailyWindowResetAt = dailyRow.resetAt;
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
        } else await edit(ctx, s, row, sessionToken, undo, today);
      }
      if (!undo) s.after = await fingerprint(await loadRow(ctx, s));
    }
    const now = Date.now();
    if (undo) {
      const dailyRow = await ctx.db
        .query('rateLimits')
        .withIndex('by_key', (q) => q.eq('key', dailyKey))
        .first();
      if (dailyRow && dailyRow.resetAt > now) {
        const chargedInThisWindow =
          batch.dailyCharged !== undefined && batch.dailyWindowResetAt === dailyRow.resetAt
            ? batch.dailyCharged
            : batch.dailyCharged === undefined &&
                plan.limits.aiChangesPerDay !== null &&
                batch.executedAt !== undefined &&
                batch.executedAt >= dailyRow.resetAt - DAY &&
                batch.executedAt <= dailyRow.resetAt
              ? stepWeight
              : 0;
        if (chargedInThisWindow > 0) {
          await ctx.db.patch('rateLimits', dailyRow._id, {
            count: Math.max(0, dailyRow.count - chargedInThisWindow),
          });
        }
      }
    }
    await ctx.db.patch('bearBatches', batchId, {
      status,
      steps,
      ...(undo
        ? { undoneAt: now }
        : {
            executedAt: now,
            ...(dailyCharged !== undefined ? { dailyCharged, dailyWindowResetAt } : {}),
          }),
    });
    return status;
  },
});

function weight(steps: Step[]) {
  return steps.reduce((n, s) => n + (s.items?.length ?? s.questions?.length ?? 1), 0);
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

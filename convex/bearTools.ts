import { ConvexError, v, type Infer } from 'convex/values';
import { looksLikeCode } from './aiGuard';
import { addDaysToDayKey } from './recallHelpers';
import { cleanRepeat, isTime, repeatFrom } from '../src/utils/repeat';

const str = v.string();
const opt = v.optional(str);
const where = { space: opt };
const selection = { ...where, query: str, limit: v.optional(v.number()), kind: opt, target: opt };
const tags = v.array(str);
const task = { title: opt, dueDate: opt, dueTime: opt, repeat: opt };
export const tool = v.union(
  v.object({ name: v.literal('search_notes'), ...selection }),
  v.object({ name: v.literal('create_task'), ...where, ...task, fromToday: v.optional(v.boolean()) }),
  v.object({ name: v.literal('update_task'), ...where, ...task, task: str, done: v.optional(v.boolean()) }),
  v.object({ name: v.literal('create_thought'), ...where, text: str, tags: v.optional(tags) }),
  v.object({ name: v.literal('add_checklist_items'), ...where, checklist: opt, newTitle: opt, items: v.array(str) }),
  v.object({ name: v.literal('create_board_card'), board: opt, title: opt, note: opt, checklist: opt, summarize: opt }),
  v.object({ name: v.literal('add_tags'), ...selection, tags }),
  v.object({ name: v.literal('remove_tags'), ...selection, tags }),
  v.object({ name: v.literal('move_items'), ...selection, targetSpace: str }),
  v.object({ name: v.literal('start_recall'), ...where, topic: opt }),
  v.object({ name: v.literal('add_to_recall'), ...where, item: str }),
  v.object({ name: v.literal('connect_notes'), first: str, second: str })
);
export type Tool = Infer<typeof tool>;
export type Language = 'en' | 'id';
export const langValidator = v.union(v.literal('en'), v.literal('id'));
export const BATCH_LIMIT = 20;

const descriptions: Record<Tool['name'], string> = {
  search_notes: 'Find or answer about saved notes, checklists or board cards. Use * for recent notes.',
  create_task: 'Add one NEW task by title OR fromToday=true for one task per note created today. Never for a task the user already has. Keep the day, time and repeat out of title.',
  update_task: 'Change, schedule, reschedule or postpone a task the user already has ("schedule my dentist task for Friday", "jadwalkan tugas laporan besok"). Identify it by its old title in task. Include only requested changes.',
  create_thought: 'Save a new text thought.',
  add_checklist_items: 'Append to checklist by title OR create using newTitle.',
  create_board_card: 'board is an OPTIONAL destination space name (omit for current space; NEVER put the checklist title in board). Supply title and optional note OR checklist title (use * for this checklist) to convert all rows OR summarize with a topic to answer and save a summary.',
  add_tags: 'Tag matching notes. Pass an exact/quoted title verbatim in query and use target="one" for one note ("the note \\"Dieter Rams\\""), or target="many" for multiple ("my X notes"). Use limit for last N.',
  remove_tags: 'Remove only the named tags from matching notes. Pass an exact/quoted title verbatim and use target="one" for one item or target="many" for multiple.',
  move_items: 'Move matching items to targetSpace by name. Pass an exact/quoted title verbatim and use target="one" for a singular request ("my X note") or target="many" for multiple.',
  start_recall: 'Quiz or test the user on a topic or space (for "quiz me", "test me", "kuis aku", "tanya aku").',
  add_to_recall: 'Make questions from a single note identified by item title.',
  connect_notes: 'Accept an existing Possible connection between two note titles.',
};

// Keep the native function declarations and the internal Convex validator in sync.
export const declarations = tool.members.map(({ fields }) => {
  const args = Object.entries(fields).filter(([key]) => key !== 'name');
  return {
    name: fields.name.value,
    description: descriptions[fields.name.value],
    parameters: {
      type: 'OBJECT',
      properties: Object.fromEntries(args.map(([key, field]) => [key,
        field.kind === 'array' ? { type: 'ARRAY', items: { type: 'STRING' } }
          // Convex calls v.number() "float64". Gemini needs the semantic type.
          : { type: key === 'limit' ? 'INTEGER' : field.kind.toUpperCase() },
      ])),
      required: args.filter(([, field]) => field.isOptional !== 'optional').map(([key]) => key),
    },
  };
});

export function fail(code: string): never { throw new ConvexError('bear_' + code); }
export type BatchState = 'pending' | 'cancelled' | 'done' | 'undone';
export type Decision = 'confirm' | 'cancel' | 'undo';

// A timed-out WebSocket request can arrive again via HTTPS.
export function nextState(current: BatchState, decision: Decision): BatchState {
  const next = decision === 'undo' ? 'undone' : decision === 'cancel' ? 'cancelled' : 'done';
  if (current !== next && current !== (decision === 'undo' ? 'done' : 'pending')) fail('changed');
  return next;
}

export function checkSize(count: number) {
  if (count > BATCH_LIMIT) fail('size');
  if (count < 1) fail('missing');
}
export function checkedText(text: string, max = 200) {
  if (!text.trim() || text.length > max || looksLikeCode(text) || /[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/.test(text)) fail('invalid');
  return text.trim();
}
export function validateTool(call: Tool, today: string) {
  for (const [key, value] of Object.entries(call)) {
    if (typeof value === 'string') checkedText(value, key === 'text' || key === 'note' ? 1600 : 200);
  }
  if ('dueDate' in call && call.dueDate !== undefined) {
    const d = call.dueDate;
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || d !== addDaysToDayKey(d, 0) || d < today) fail('date');
  }
  if (call.name === 'create_task' || call.name === 'update_task') {
    if (call.dueTime !== undefined && !isTime(call.dueTime)) fail('date');
    if (call.repeat !== undefined && call.repeat !== 'none') {
      const repeat = cleanRepeat(call.repeat);
      if (!repeat) fail('invalid');
      call.repeat = repeat;
      // A repeat needs a first day. One that doesn't fit moves to the first that does.
      if (call.name === 'create_task' || call.dueDate) call.dueDate = repeatFrom(repeat, call.dueDate ?? today);
    }
    if (call.name === 'create_task') {
      if (call.repeat === 'none') call.repeat = undefined;
      if (call.dueTime) call.dueDate ??= today;
    }
  }
  if ('limit' in call && call.limit !== undefined) {
    if (!Number.isInteger(call.limit)) fail('invalid');
    checkSize(call.limit);
  }
  if ('kind' in call && call.kind && !['thought', 'card', 'checklist', 'task'].includes(call.kind)) fail('invalid');
  if ('target' in call && call.target && !['one', 'many'].includes(call.target)) fail('invalid');
  if ('tags' in call && call.tags) {
    checkSize(call.tags.length);
    call.tags = [...new Set(call.tags.map(t => {
      const tag = checkedText(t.replace(/^#/, ''), 40).toLowerCase();
      if (!/^[\p{L}\p{N}_-]+$/u.test(tag)) fail('invalid');
      return tag;
    }))];
  }
  if (call.name === 'add_checklist_items') {
    if (!!call.newTitle === !!call.checklist) fail('invalid');
    checkSize(call.items.length);
    for (const item of call.items) if (checkedText(item).includes('\n')) fail('invalid');
  }
  if (call.name === 'create_task' && !!call.title === !!call.fromToday) fail('invalid');
  if (call.name === 'update_task' && !call.title && !call.dueDate && !call.dueTime && !call.repeat && call.done === undefined) fail('invalid');
  if (call.name === 'create_board_card' &&
      ([call.title, call.checklist, call.summarize].filter(Boolean).length !== 1 || (call.note && !call.title))) fail('invalid');
}

export const step = v.object({
  tool: v.string(), kind: v.union(v.literal('thought'), v.literal('canvas_item'), v.literal('todo')),
  id: str, owner: str, spaceId: str, space: str, shared: v.boolean(), label: str,
  title: opt, text: opt, tags: v.optional(tags), items: v.optional(v.array(str)),
  dueDate: opt, dueTime: opt, repeat: opt, done: v.optional(v.boolean()), from: opt, fromName: opt,
  before: opt, after: opt, previous: opt,
  source: v.optional(v.object({ owner: str, spaceId: str, id: str, hash: str })),
  second: opt, secondLabel: opt, secondSpace: opt, recap: v.optional(v.id('aiRecaps')), suggestion: opt,
  connection: opt, sourceHash: opt, topic: opt,
  questions: v.optional(v.array(v.object({ question: str, answer: str, language: langValidator }))),
  cardIds: v.optional(v.array(v.id('recallCards'))),
});
export type Step = Infer<typeof step>;

export function preview(s: Step) {
  const { tool, kind, id, spaceId, space, shared, label, title, text, tags, items, dueDate, dueTime, repeat, done,
    fromName, second, secondLabel, secondSpace, topic, questions } = s;
  return { tool, kind, id, spaceId, space, shared, label, title, text, tags, items, dueDate, dueTime, repeat, done,
    fromName, second, secondLabel, secondSpace, topic, questions };
}

export type ReviewFilter = { spaceId?: string; topic?: string; sourceId?: string };
export type BearLimitMeta = {
  scope: 'user' | 'global' | 'daily' | 'recall';
  used: number;
  limit: number;
  resetAt: number;
  planName?: string;
  planSlug?: string;
};
export type BearResult = {
  ok: boolean; reply?: string; blocked?: boolean; error?: string; errorDetail?: string;
  limitMeta?: BearLimitMeta;
  review?: ReviewFilter;
  batch?: { id: string; steps: ReturnType<typeof preview>[] };
  links?: { kind: Step['kind']; id: string; spaceId: string; label: string }[];
};

const ALLOWED_FIELDS: Record<Tool['name'], Set<string>> = Object.fromEntries(
  tool.members.map(({ fields }) => [
    fields.name.value,
    new Set(Object.keys(fields).filter((k) => k !== 'name')),
  ])
) as Record<Tool['name'], Set<string>>;

/**
 * Cleans minor provider formatting quirks (null/empty optional fields, stringified integer limits,
 * query->topic on start_recall, redundant title alongside checklist on create_board_card)
 * while still rejecting unknown tool names or unexpected/spoofed keys like ownerId.
 */
export function sanitizeRawToolCall(
  name: string,
  rawArgs: Record<string, unknown> | undefined
): Tool {
  const allowed = ALLOWED_FIELDS[name as Tool['name']];
  if (!allowed || (rawArgs && 'name' in rawArgs)) fail('invalid');
  const out: Record<string, unknown> = { name };
  const input = { ...(rawArgs ?? {}) };

  // Common provider slips that are safe to normalize strictly within schema
  if (name === 'start_recall' && input.topic === undefined && typeof input.query === 'string') {
    input.topic = input.query;
    delete input.query;
  }
  if (name === 'create_board_card' && typeof input.checklist === 'string' && input.checklist.trim()) {
    delete input.title;
    delete input.note;
    if (typeof input.board === 'string') {
      const b = input.board.trim().toLowerCase();
      const c = input.checklist.trim().toLowerCase();
      if (b === c || /\b(checklist|daftar|kartu|cards?)\b/i.test(b)) {
        delete input.board;
      }
    }
  }

  for (const [k, rawVal] of Object.entries(input)) {
    // Reject unknown/spoofed fields (e.g. ownerId) immediately
    if (!allowed.has(k)) fail('invalid');
    if (rawVal === null || rawVal === undefined) continue;
    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      if (k === 'limit') {
        const n = Number(trimmed);
        if (!Number.isInteger(n)) fail('invalid');
        out[k] = n;
        continue;
      }
      out[k] = trimmed;
      continue;
    }
    if (k === 'limit' && typeof rawVal === 'number') {
      out[k] = Number.isFinite(rawVal) ? Math.trunc(rawVal) === rawVal ? rawVal : fail('invalid') : fail('invalid');
      continue;
    }
    out[k] = rawVal;
  }
  return out as Tool;
}

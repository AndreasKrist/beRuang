import { v } from 'convex/values';
import { plainTitle } from '../src/utils/plainTitle';
import { cleanRepeat, isDay, isTime, repeatFrom, repeatLabel } from '../src/utils/repeat';
import { changedFields, MOST_NOTE } from '../src/utils/taskMerge';
import { clockIn } from '../src/utils/zones';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { randomHex, sha256Hex } from './auth';
import { changes, record, refuse, taskUrl, type Caller, type Done } from './claudeChanges';
import { zoneOf } from './mcpAuth';
import { countForNew } from './ownedCounts';
import { resolveEffectivePlanForUser } from './plansHelper';
import { followRepeat, nextStamp } from './workspace';

/*
 * What a connected Claude can do with tasks (docs/claude-connector.md): add them, change the fields it names, and add
 * steps. It never deletes one, never replaces a note, and only reaches spaces of the person themself.
 */

type Todo = Doc<'todos'>;
const MOST_SUBTASKS = 50;

/** One line, without marks that turn text around or can't be seen. */
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
const nameOf = (task: Todo) => plainTitle(task.title) || 'Untitled task';
const stepsOf = (titles: string[]) => titles.map((title) => ({ id: `sub-${randomHex(8)}`, title: oneLine(title), done: false }));
const same = (title: string) => oneLine(title).toLowerCase();

const today = async (ctx: MutationCtx, who: Caller) => clockIn(await zoneOf(ctx, who), Date.now()).day;

async function ownTask(ctx: MutationCtx, { ownerId }: Caller, id: string): Promise<Todo> {
  const task = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
  return task ?? refuse('There is no task with this id in the user’s own spaces.');
}
async function ownSpace(ctx: MutationCtx, { ownerId }: Caller, id: string): Promise<Doc<'spaces'>> {
  const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
  return space ?? refuse(`There is no space with the id "${id}" among the user’s own spaces. Ids come from list_spaces.`);
}

interface Timing { due_date?: string | null; due_time?: string | null; repeat?: string | null }
/** The day, the time and the repeat after a change. Like in the app, a time or a repeat never stands without a day. */
function timing(wish: Timing, now: Pick<Todo, 'dueDate' | 'dueTime' | 'repeat'>, day: string): Pick<Todo, 'dueDate' | 'dueTime' | 'repeat'> {
  if (wish.due_date === null) {
    if (wish.due_time || wish.repeat) refuse('A task without a date can’t have a time or a repeat. Give a due_date, or leave out due_time and repeat.');
    return { dueDate: undefined, dueTime: undefined, repeat: undefined };
  }
  if (wish.due_date !== undefined && !isDay(wish.due_date)) refuse(`"${wish.due_date}" is not a date. Write it as YYYY-MM-DD.`);
  if (wish.due_time && !isTime(wish.due_time)) refuse(`"${wish.due_time}" is not a time. Write it as HH:MM, from 00:00 to 23:59.`);
  const repeat = wish.repeat === undefined ? now.repeat : wish.repeat === null ? undefined
    : cleanRepeat(wish.repeat) ?? refuse(`"${wish.repeat}" is not a repeat. Write daily, weekdays, weekly:1,4 (0 is Sunday) or monthly:5.`);
  const dueTime = wish.due_time === undefined ? now.dueTime : wish.due_time ?? undefined;
  let dueDate = wish.due_date ?? now.dueDate;
  // A new repeat starts on the first day that fits.
  if (wish.repeat && repeat) dueDate = repeatFrom(repeat, wish.due_date ?? (now.dueDate && now.dueDate > day ? now.dueDate : day));
  if (dueTime && !dueDate) refuse('A time needs a day: give due_date too.');
  return { dueDate, dueTime, repeat };
}

function sourceOf(source: { label: string; url?: string } | undefined): Todo['source'] {
  if (!source) return undefined;
  const label = oneLine(source.label);
  if (!label) refuse('source needs a label, like who asked and when.');
  if (!source.url?.trim()) return { label };
  let url: URL | null = null;
  try { url = new URL(source.url.trim()); } catch { /* answered below */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.href.length > 500) return refuse('The url of source must be a http or https address of at most 500 characters. Leave it out if there is none.');
  return { label, url: url.href };
}

const when = (t: Pick<Todo, 'dueDate' | 'dueTime' | 'repeat'>) => [t.dueDate ? `due ${[t.dueDate, t.dueTime].filter(Boolean).join(' ')}` : 'no date', t.repeat && repeatLabel(t.repeat, 'en')].filter(Boolean).join(', ');
const shown = (t: Todo | Omit<Todo, '_id' | '_creationTime'>) => ({ id: t.clientId, title: plainTitle(t.title), url: taskUrl(t.clientId), space_id: t.spaceId, status: t.done ? 'done' : 'open', due_date: t.dueDate, due_time: t.dueTime, repeats: t.repeat });
const tail = (action: string) => `Action id: ${action} (undo_last_change takes it back).`;

/* New tasks */

const newTask = v.object({
  space_id: v.string(), title: v.string(), due_date: v.optional(v.string()), due_time: v.optional(v.string()), important: v.optional(v.boolean()), repeat: v.optional(v.string()),
  note: v.optional(v.string()), subtasks: v.optional(v.array(v.string())), source: v.optional(v.object({ label: v.string(), url: v.optional(v.string()) })), dedupe_key: v.optional(v.string()),
});

export const createTasks = changes('createTasks', { tasks: v.array(newTask) }, async (ctx, who, { tasks }) => {
  const { ownerId, user, connection } = who;
  const now = Date.now();
  const day = await today(ctx, who);
  const spaces = new Map<string, Doc<'spaces'>>();
  const found = new Map<string, Omit<Todo, '_id' | '_creationTime'>>();
  const fresh: Omit<Todo, '_id' | '_creationTime'>[] = [];
  const answers: { task: Omit<Todo, '_id' | '_creationTime'>; old: boolean }[] = [];
  for (const [i, wish] of tasks.entries()) {
    const title = oneLine(wish.title);
    if (!title) refuse(`Task ${i + 1} has no title.`);
    if (!spaces.has(wish.space_id)) spaces.set(wish.space_id, await ownSpace(ctx, who, wish.space_id));
    const key = wish.dedupe_key?.trim();
    const dedupe = key ? await sha256Hex(key) : undefined;
    const before = dedupe && (found.get(dedupe) ?? await ctx.db.query('todos').withIndex('by_owner_dedupe', (q) => q.eq('ownerId', ownerId).eq('dedupe', dedupe)).first());
    if (before) { answers.push({ task: before, old: true }); continue; }
    const task = {
      ownerId, clientId: `todo-${now.toString(36)}-${randomHex(5)}`, spaceId: wish.space_id, title, done: false, priority: wish.important ? 'high' : 'medium',
      ...timing(wish, {}, day), note: wish.note?.trim() ? wish.note : undefined, subtasks: wish.subtasks?.length ? stepsOf(wish.subtasks) : undefined,
      source: sourceOf(wish.source), dedupe, byClaude: { connectionId: connection._id, name: connection.clientName, at: now },
      // The newest is on top in the app, so the first one asked for gets the latest moment.
      createdAt: now - i, updatedAt: now,
    };
    if (dedupe) found.set(dedupe, task);
    fresh.push(task);
    answers.push({ task, old: false });
  }
  if (fresh.length) {
    const plan = await resolveEffectivePlanForUser(ctx, user);
    const most = plan.limits.maxTodos;
    if (most !== null) {
      const room = most - (await countForNew(ctx, ownerId, 'todos', most, fresh.length));
      if (room < fresh.length) refuse(`No task was created. The user’s ${plan.name} plan has room for ${most} tasks, and ${room > 0 ? `only ${room} more fit` : 'it is full'}. They can delete some in beRuang.`);
    }
  }
  const batchId = fresh.length > 1 ? randomHex(8) : undefined;
  let action = '';
  for (const task of fresh) {
    await ctx.db.insert('todos', task);
    const id = await record(ctx, who, who.callHash, { tool: 'create_tasks', targetKind: 'todo', targetId: task.clientId, spaceId: task.spaceId, title: plainTitle(task.title), count: fresh.length, stamp: task.updatedAt, batchId, createdAt: now });
    action ||= String(id);
  }
  const line = ({ task, old }: (typeof answers)[number]) => `- **${plainTitle(task.title)}** (task id: ${task.clientId}): ${when(task)}, space: ${spaces.get(task.spaceId)?.name ?? task.spaceId}${task.subtasks ? `, ${task.subtasks.length} sub-tasks` : ''}${old ? `. Already there${task.done ? ' and done' : ''}, so it wasn’t created again` : ''}. ${taskUrl(task.clientId)}`;
  return {
    text: [fresh.length ? `Created ${fresh.length} ${fresh.length === 1 ? 'task' : 'tasks'} in beRuang:` : 'Nothing new was created:', ...answers.map(line), ...(action ? [tail(action)] : [])].join('\n'),
    about: { action_id: action || undefined, created: fresh.length, tasks: answers.map(({ task, old }) => ({ ...shown(task), already_there: old || undefined })) },
  };
});

/* Changing one */

/** Writes a change and remembers how it was. Only the fields that are named are touched. */
async function change(ctx: MutationCtx, who: Caller, tool: string, task: Todo, fields: Partial<Todo>, how: { before?: object; after?: object; count?: number }): Promise<{ task: Todo; action: string }> {
  const updatedAt = nextStamp(task.updatedAt);
  await ctx.db.patch(task._id, { ...fields, updatedAt });
  const action = await record(ctx, who, who.callHash, { tool, targetKind: 'todo', targetId: task.clientId, spaceId: fields.spaceId ?? task.spaceId, title: plainTitle(fields.title) || nameOf(task), stampBefore: task.updatedAt, stamp: updatedAt, ...how });
  return { task: { ...task, ...fields, updatedAt }, action: String(action) };
}
const unchanged = (task: Todo, why: string): Done => ({ text: `${why} Nothing was changed on "${nameOf(task)}" (task id: ${task.clientId}).`, about: { changed: false, task: shown(task) } });

const text = v.optional(v.string());
const clearable = v.optional(v.union(v.string(), v.null()));
export const updateTask = changes('changeTasks', {
  task_id: v.string(), title: text, due_date: clearable, due_time: clearable, repeat: clearable, important: v.optional(v.boolean()), space_id: text, append_note: text,
}, async (ctx, who, a) => {
  const task = await ownTask(ctx, who, a.task_id);
  const wanted: Partial<Todo> = {};
  if (a.title !== undefined) wanted.title = oneLine(a.title) || refuse('The title can’t be empty.');
  if (a.due_date !== undefined || a.due_time !== undefined || a.repeat !== undefined) Object.assign(wanted, timing(a, task, await today(ctx, who)));
  if (a.important !== undefined) wanted.priority = a.important ? 'high' : task.priority === 'high' ? 'medium' : task.priority;
  if (a.space_id !== undefined) wanted.spaceId = (await ownSpace(ctx, who, a.space_id)).clientId;

  const now = { ...task, ...wanted };
  const fields = changedFields(task, now);
  const pick = (from: Todo) => Object.fromEntries(fields.map((f) => [f, from[f]]));
  const [before, after]: Record<string, unknown>[] = [pick(task), pick(now)];
  const patch: Partial<Todo> = pick(now);
  if (a.append_note?.trim()) {
    const lang = who.user.language === 'id' ? 'id-ID' : 'en-GB';
    const date = new Date(Date.now()).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: await zoneOf(ctx, who) });
    // What is there stays exactly as it is, down to the last space: an open tab finds the added part by that.
    const old = task.note ?? '';
    patch.note = `${old.trim() ? `${old}\n\n` : ''}[Claude, ${date}]\n${a.append_note.trim()}`;
    if (patch.note.length > MOST_NOTE) refuse(`The note of this task is too full for this: it holds ${MOST_NOTE} characters and has ${old.length}. Nothing was changed. add_task_note saves longer texts next to the task.`);
    before.noteLength = old.trim() ? old.length : 0;
    after.note = true;
  }
  if (!Object.keys(patch).length) return unchanged(task, 'The task is already like this.');
  const done = await change(ctx, who, 'update_task', task, patch, { before, after });
  const names: Record<string, string> = { spaceId: 'space', title: 'title', priority: 'importance', dueDate: 'date', dueTime: 'time', repeat: 'repeat', note: 'note (added at the end)' };
  return {
    text: `Changed ${Object.keys(patch).map((f) => names[f]).join(', ')} of **${nameOf(done.task)}** (task id: ${task.clientId}): ${when(done.task)}. ${taskUrl(task.clientId)}\n${tail(done.action)}`,
    about: { action_id: done.action, changed: true, task: shown(done.task) },
  };
});

export const addSubtasks = changes('changeTasks', { task_id: v.string(), titles: v.array(v.string()), mark_first_as_next: v.optional(v.boolean()) }, async (ctx, who, a) => {
  const task = await ownTask(ctx, who, a.task_id);
  const old = task.subtasks ?? [];
  const known = new Set(old.map((s) => same(s.title)));
  const titles = a.titles.filter((t) => { const key = same(t); if (!key || known.has(key)) return false; known.add(key); return true; });
  if (!titles.length) return unchanged(task, 'These sub-tasks are already there.');
  if (old.length + titles.length > MOST_SUBTASKS) refuse(`A task holds ${MOST_SUBTASKS} sub-tasks and this one has ${old.length}, so ${titles.length} more don’t fit. Nothing was changed.`);
  const steps = stepsOf(titles);
  const subtasks = a.mark_first_as_next ? [...steps, ...old] : [...old, ...steps];
  const { action } = await change(ctx, who, 'add_subtasks', task, { subtasks }, { after: { subtasks: steps.map((s) => s.id) }, count: steps.length });
  const skipped = a.titles.length - titles.length;
  return {
    text: `Added ${steps.length} ${steps.length === 1 ? 'sub-task' : 'sub-tasks'} to **${nameOf(task)}** (task id: ${task.clientId})${a.mark_first_as_next ? `. First in the list: "${steps[0].title}"` : ''}${skipped ? `. ${skipped} already there or empty` : ''}. ${taskUrl(task.clientId)}\n${steps.map((s) => `- [ ] ${s.title} (sub-task id: ${s.id})`).join('\n')}\n${tail(action)}`,
    about: { action_id: action, task: shown(task), added: steps.map(({ id, title }) => ({ id, title })), subtasks_total: subtasks.length },
  };
});

export const setSubtaskDone = changes('changeTasks', { task_id: v.string(), subtask_id: v.string(), done: v.boolean() }, async (ctx, who, a) => {
  const task = await ownTask(ctx, who, a.task_id);
  const step = task.subtasks?.find((s) => s.id === a.subtask_id) ?? refuse('This task has no sub-task with this id. get_task shows them.');
  if (step.done === a.done) return unchanged(task, `The sub-task "${step.title}" is already ${a.done ? 'done' : 'open'}.`);
  const subtasks = task.subtasks!.map((s) => (s.id === step.id ? { ...s, done: a.done } : s));
  const { action } = await change(ctx, who, 'set_subtask_done', task, { subtasks }, { after: { subtask: step.id, done: a.done } });
  const left = subtasks.filter((s) => !s.done).length;
  return {
    text: `"${step.title}" is ${a.done ? 'done' : 'open again'}. ${left ? `${left} of ${subtasks.length} sub-tasks of` : 'All sub-tasks are done of'} **${nameOf(task)}**${left ? ' are left' : ''}. ${taskUrl(task.clientId)}\n${tail(action)}`,
    about: { action_id: action, task: shown(task), subtask: { id: step.id, title: step.title, done: a.done }, subtasks_left: left },
  };
});

export const completeTask = changes('finishTasks', { task_id: v.string(), done: v.boolean() }, async (ctx, who, a) => {
  const task = await ownTask(ctx, who, a.task_id);
  if (task.done === a.done) return unchanged(task, `The task is already ${a.done ? 'done' : 'open'}.`);
  // The next one first: what is remembered about this change includes it.
  const next = task.repeat ? await followRepeat(ctx, { ...task, done: a.done }, task.repeat, await today(ctx, who)) : null;
  const { action } = await change(ctx, who, 'complete_task', task, { done: a.done, doneAt: a.done ? Date.now() : undefined }, { before: { doneAt: task.doneAt }, after: { done: a.done, next: next ?? undefined } });
  const following = next && (await ownTask(ctx, who, next.id));
  return {
    text: `**${nameOf(task)}** (task id: ${task.clientId}) is ${a.done ? 'done' : 'open again'}.${following ? ` It repeats: the next one is ${when(following)} (task id: ${next.id}).` : ''} ${taskUrl(task.clientId)}\n${tail(action)}`,
    about: { action_id: action, task: { ...shown(task), status: a.done ? 'done' : 'open' }, next_task: following ? shown(following) : undefined },
  };
});

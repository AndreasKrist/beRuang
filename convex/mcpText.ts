import { repeatLabel } from '../src/utils/repeat';

/* The answers as Markdown. The same things are in the structured answer; this is what most programs show. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = any;

const lines = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join('\n');
const dots = (...parts: unknown[]) => parts.filter(Boolean).join(' · ');
const section = (title: string, rows: string[]) => (rows.length ? `\n## ${title}\n${rows.join('\n')}` : '');
const quoted = (text: string) => text.split('\n').map((l) => `> ${l}`).join('\n');
const more = (a: Answer) => (a.next_cursor ? `\nThere is more: call again with cursor "${a.next_cursor}".` : '');
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const when = (t: Answer) => [t.due_date, t.due_time].filter(Boolean).join(' ');
const task = (t: Answer) => lines(
  `- **${t.title}** (task id: ${t.id})`,
  `  ${dots(t.status === 'done' && 'done', when(t) ? `due ${when(t)}` : 'no date', t.repeats && repeatLabel(t.repeats, 'en'), t.priority !== 'normal' && t.priority, t.subtasks && `sub-tasks ${t.subtasks}`, t.space && `space: ${t.space}`, t.notes_from_claude && `${t.notes_from_claude} notes from Claude`, t.made_by_claude && 'made by Claude')}`,
  t.note_excerpt && `  Note: ${t.note_excerpt}`,
);
const week = (t: Answer) => `- **${t.title}** (task id: ${t.id}): ${dots(t.done_on && `done ${t.done_on}`, when(t) ? `due ${when(t)}` : !t.done_on && 'no date', t.repeats && repeatLabel(t.repeats, 'en'), t.important && 'important', t.subtasks && `sub-tasks ${t.subtasks}`, t.space && `space: ${t.space}`, t.last_change && `last change ${t.last_change}`)}`;
const thought = (t: Answer) => lines(
  `- **${t.title}** (thought id: ${t.id})`,
  t.excerpt && `  ${t.excerpt}`,
  `  ${dots(t.space && `space: ${t.space}`, t.tags && t.tags.map((x: string) => `#${x}`).join(' '), t.pinned && 'pinned', t.made_by_claude && 'made by Claude', t.source && `source: ${dots(t.source.title, t.source.url)}`, `changed ${t.updated_at.slice(0, 10)}`)}`,
);
const link = (l: Answer) => lines(`- ${l.url}`, dots(l.title, l.author) && `  ${dots(l.title, l.author)}`, l.description && `  Saved text: ${l.description}`, l.video_note && `  ${l.video_note}`, l.from && `  In: ${l.from}`);
const file = (f: Answer) => `- ${dots(f.name, f.type, size(f.bytes), f.caption)} (file id: ${f.id})`;
const connection = (c: Answer) => lines(`- ${c.type}: **${c.title}** (id: ${c.id})${c.label ? `, "${c.label}"` : ''}`, dots(c.excerpt, c.url) && `  ${dots(c.excerpt, c.url)}`);

const TEXT: Record<string, (a: Answer) => string> = {
  list_spaces: (a) => (a.spaces.length ? a.spaces.map((s: Answer) => `- **${s.name}** (space id: ${s.id})${s.has_brief ? ', has a brief' : ''}`).join('\n') : 'There are no spaces yet.'),
  get_today: (a) => lines(
    `Today is ${a.today}, ${a.time_now} (${a.time_zone}).`,
    section(a.more_overdue ? 'Overdue (the latest; more with list_tasks due=overdue)' : 'Overdue', a.overdue.map(task)),
    section('Today', a.due_today.map(task)),
    section('Tomorrow', a.due_tomorrow.map(task)),
    !a.overdue.length && !a.due_today.length && !a.due_tomorrow.length && '\nNo task is due by tomorrow. Tasks without a date: list_tasks with due=none.',
    section('Thoughts changed last', a.recent_thoughts.map(thought)),
    a.spaces_with_brief.length > 0 && `\nSpaces with a brief (get_context): ${a.spaces_with_brief.map((s: Answer) => `${s.name} (space id: ${s.id})`).join(', ')}`,
  ),
  list_tasks: (a) => (a.items.length ? a.items.map(task).join('\n') : a.next_cursor ? 'Nothing on this page.' : 'No tasks like this.') + more(a),
  get_task: (a) => lines(
    `# ${a.task.title}`,
    dots(`id: ${a.task.id}`, a.task.status, when(a.task) ? `due ${when(a.task)}` : 'no date', a.task.repeats && repeatLabel(a.task.repeats, 'en'), a.task.priority !== 'normal' && a.task.priority, a.task.space && `space: ${a.task.space}`, a.task.made_by_claude && 'made by Claude'),
    a.task.has_brief && `The space of this task has a brief (get_context with space_id ${a.task.space_id}).`,
    a.last_progress && `\n## Where the work stands (${dots(a.last_progress.created_at.slice(0, 10), a.last_progress.title)})\n${quoted(a.last_progress.body)}`,
    a.task.source && `From: ${dots(a.task.source.label, a.task.source.url)}`,
    a.task.note && `\n## Note\n${quoted(a.task.note)}`,
    section('Sub-tasks', (a.task.subtasks ?? []).map((s: Answer) => `- [${s.done ? 'x' : ' '}] ${s.title} (sub-task id: ${s.id})`)),
    a.linked_thought && lines(`\n## Linked thought: ${a.linked_thought.title} (id: ${a.linked_thought.id})`, a.linked_thought.body && quoted(a.linked_thought.body), a.linked_thought.quote && `Quote:\n${quoted(a.linked_thought.quote)}`),
    section('Connected', a.connections.map(connection)),
    section('Links', a.links.map(link)),
    section('Files', a.files.map(file)),
    section('Earlier notes from Claude', a.notes_from_claude.map((n: Answer) => `### ${dots(n.title || n.kind, n.created_at.slice(0, 10))}\n${quoted(n.body)}`)),
  ),
  get_day_plan: (a) => (a.has_plan ? lines(
    `# Plan for ${a.day}${a.day === a.today ? ' (today)' : ''}`,
    a.summary && quoted(a.summary),
    ...a.items.map((s: Answer, i: number) => lines(`${i + 1}. ${s.start ? `${s.start}${s.end ? `–${s.end}` : ''} ` : ''}**${s.text}**`, s.task_id && `   Task: ${dots(s.task, s.status)} (task id: ${s.task_id})`, s.note && `   ${s.note.replace(/\s+/g, ' ')}`)),
  ) : `There is no plan for ${a.day}${a.day === a.today ? ' (today)' : ''} yet.`),
  get_week: (a) => lines(
    `The week around ${a.today}${a.space ? ` in ${a.space}` : ''}: ${a.from} to ${a.to}.`,
    section(`Done in the last 7 days${a.more_done ? ' (the latest)' : ''}`, a.done.map(week)),
    !a.done.length && '\nNothing was ticked in the last 7 days.',
    section(`Overdue${a.more_overdue ? ' (the latest; more with list_tasks due=overdue)' : ''}`, a.overdue.map(week)),
    section(`Due from today until ${a.to}${a.more_next ? ' (the first; more with list_tasks due=upcoming)' : ''}`, a.next_7_days.map(week)),
    section(`Open and not changed for more than 14 days${a.more_unchanged ? ' (the oldest)' : ''}`, a.unchanged_14_days.map(week)),
    section('Thoughts changed last', a.recent_thoughts.map(thought)),
  ),
  get_context: (a) => lines(
    `# About the user\n${a.about_me ? quoted(a.about_me) : 'Nothing written yet.'}`,
    a.space && `\n# Brief of ${a.space} (space id: ${a.space_id})\n${a.brief ? quoted(a.brief) : 'This space has no brief yet.'}`,
    a.briefs && section('Briefs of spaces (the start of each)', a.briefs.map((b: Answer) => `- **${b.space}** (space id: ${b.space_id}): ${b.excerpt.replace(/\s+/g, ' ')}`)),
    a.briefs && !a.briefs.length && '\nNo space has a brief yet.',
  ),
  list_thoughts: (a) => (a.items.length ? a.items.map(thought).join('\n') : a.next_cursor ? 'Nothing on this page.' : 'No thoughts like this.') + more(a),
  get_thought: (a) => lines(
    `# ${a.title}`,
    dots(`id: ${a.id}`, a.space && `space: ${a.space}`, a.tags.map((x: string) => `#${x}`).join(' '), a.pinned && 'pinned', a.prompt_for && `a prompt for ${a.prompt_for}`, a.made_by_claude && 'made by Claude', `changed ${a.updated_at.slice(0, 10)}`),
    a.body && `\n${quoted(a.body)}`,
    a.body_was_cut && '(The text goes on in beRuang.)',
    a.quote && `\n## Quote\n${quoted(a.quote)}`,
    a.source && `\n## Source\n${lines(dots(a.source.title, a.source.author), a.source.url, a.source.description && `Saved text: ${a.source.description}`, a.source.video_note)}`,
    section('Follow-ups', (a.follow_ups ?? []).map((f: Answer) => `- ${f.created_at.slice(0, 10)}: ${f.text}`)),
    section('Files', a.files.map(file)),
    section('Connected', a.connections.map(connection)),
  ),
  list_board: (a) => (a.items.length ? a.items.map((c: Answer) => lines(
    `- ${c.kind}: **${c.title ?? 'untitled'}** (card id: ${c.id})`,
    dots(c.text, c.details, c.link && dots(c.link.url, c.link.author, c.link.description)) && `  ${dots(c.text, c.details, c.link && dots(c.link.url, c.link.author, c.link.description))}`,
    c.link?.video_note && `  ${c.link.video_note}`,
    dots(c.colors?.join(' '), c.collection && `collection: ${c.collection}`, c.tags?.map((x: string) => `#${x}`).join(' '), c.file_id && `file id: ${c.file_id}`) && `  ${dots(c.colors?.join(' '), c.collection && `collection: ${c.collection}`, c.tags?.map((x: string) => `#${x}`).join(' '), c.file_id && `file id: ${c.file_id}`)}`,
  )).join('\n') : a.next_cursor ? 'Nothing on this page.' : 'This board is empty.') + more(a),
  list_prompts: (a) => (a.items.length ? a.items.map((p: Answer) => lines(`- **${p.title}** (thought id: ${p.id}): for ${p.for}${p.space ? `, space: ${p.space}` : ''}, ${p.characters} characters`, p.excerpt && `  ${p.excerpt}`)).join('\n') : a.next_cursor ? 'Nothing on this page.' : 'No prompts are kept yet.') + more(a),
  search: (a) => (a.items.length ? a.items.map((f: Answer) => lines(`- ${f.type}: **${f.title}** (id: ${f.id}${f.space ? `, space: ${f.space}` : ''})`, f.excerpt && `  ${f.excerpt}`)).join('\n') : `Nothing found for "${a.query}". Try other words.`),
};

export const asText = (tool: string, answer: unknown): string => TEXT[tool](answer);

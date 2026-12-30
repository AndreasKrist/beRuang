import type { TodoItem, WorkspaceState } from '../types/workspace';
import { plainTitle } from './plainTitle.ts';
import { repeatLabel } from './repeat.ts';
import { thoughtHeadline } from './thoughtsMigration.ts';

const MOST = 12_000;
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

const WORDS = {
  en: { from: 'From', due: 'Due', repeats: 'Repeats', note: 'Note', steps: 'Sub-tasks', thoughts: 'Connected thoughts', cards: 'Connected cards', links: 'Links' },
  id: { from: 'Dari', due: 'Tenggat', repeats: 'Berulang', note: 'Catatan', steps: 'Sub-tugas', thoughts: 'Pikiran terkait', cards: 'Kartu terkait', links: 'Tautan' },
};

/** What a caption was kept as, on a card for a link. */
export function cardDescription(metaJson: string | undefined): string {
  try {
    const { description } = JSON.parse(metaJson ?? '{}') as { description?: unknown };
    return typeof description === 'string' ? description : '';
  } catch {
    return '';
  }
}

/** One task with everything around it as Markdown, for an AI that can't look into beRuang itself. Only from what this device already has. */
export function taskContext(state: WorkspaceState, todo: TodoItem, lang: 'en' | 'id'): string {
  const w = WORDS[lang];
  const linked = new Set(state.connections.flatMap((c) => (c.fromId === todo.id ? [c.toId] : c.toId === todo.id ? [c.fromId] : [])));
  if (todo.linkedNoteId) linked.add(todo.linkedNoteId);
  const thoughts = (state.thoughts ?? []).filter((t) => linked.has(t.id));
  const cards = state.canvasItems.filter((c) => linked.has(c.id));
  const links = new Map<string, string>();
  const link = (url: string | undefined, ...about: (string | undefined)[]) => { if (url && !links.has(url)) links.set(url, about.filter(Boolean).join(' · ')); };
  for (const t of thoughts) link(t.sourceUrl, t.sourceTitle, t.sourceAuthor, t.sourceMeta);
  for (const c of cards) link(c.linkUrl, c.title, c.sourceLabel, cardDescription(c.metaJson));
  for (const text of [todo.note, ...thoughts.map((t) => t.body)]) for (const url of text?.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? []) link(url.replace(/[.,;:!?]+$/, ''));

  const parts = [
    `# ${plainTitle(todo.title)}`,
    [todo.source && `${w.from}: ${[todo.source.label, todo.source.url].filter(Boolean).join(' ')}`, todo.dueDate && `${w.due}: ${[todo.dueDate, todo.dueTime].filter(Boolean).join(' ')}`, todo.repeat && `${w.repeats}: ${repeatLabel(todo.repeat, lang)}`].filter(Boolean).join('\n'),
    todo.note && `## ${w.note}\n${todo.note}`,
    todo.subtasks?.length && `## ${w.steps}\n${todo.subtasks.map((s) => `- [${s.done ? 'x' : ' '}] ${s.title}`).join('\n')}`,
    links.size > 0 && `## ${w.links}\n${[...links].slice(0, 30).map(([url, about]) => `- ${url}${about ? ` (${cut(about.replace(/\s+/g, ' '), 400)})` : ''}`).join('\n')}`,
    cards.length > 0 && `## ${w.cards}\n${cards.slice(0, 20).map((c) => `- ${cut([plainTitle(c.title), c.content === c.linkUrl ? '' : c.content].filter(Boolean).join(': ').replace(/\s+/g, ' '), 500)}`).join('\n')}`,
    thoughts.length > 0 && `## ${w.thoughts}\n${thoughts.slice(0, 20).map((t) => `### ${thoughtHeadline(t)}\n${cut([t.body, t.passage && `> ${t.passage.replaceAll('\n', '\n> ')}`].filter(Boolean).join('\n\n'), 4000)}`).join('\n\n')}`,
  ];
  return cut(parts.filter(Boolean).join('\n\n'), MOST);
}

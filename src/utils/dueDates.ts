import type { TodoItem } from '../types/workspace';

/** A calendar day in the person's own time zone, as YYYY-MM-DD. */
export function dayKey(date = new Date(), addDays = 0): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function nextMonday(date = new Date()): string {
  return dayKey(date, ((8 - date.getDay()) % 7) || 7);
}

export function dueLabel(due: string, now = new Date(), lang: 'en' | 'id' = 'en'): string {
  if (due === dayKey(now)) return lang === 'id' ? 'Hari ini' : 'Today';
  if (due === dayKey(now, 1)) return lang === 'id' ? 'Besok' : 'Tomorrow';
  if (due === dayKey(now, -1)) return lang === 'id' ? 'Kemarin' : 'Yesterday';
  const [y, m, d] = due.split('-').map(Number);
  if (!y || !m || !d) return due;
  return new Date(y, m - 1, d).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(y === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

const RANK = { high: 0, medium: 1, low: 2 };

export function groupTodos(todos: TodoItem[], now = new Date()) {
  const today = dayKey(now);
  const open = todos
    .filter((t) => !t.done)
    .sort((a, b) =>
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
      RANK[a.priority] - RANK[b.priority] || b.createdAt - a.createdAt);
  return {
    late: open.filter((t) => t.dueDate && t.dueDate < today),
    today: open.filter((t) => t.dueDate === today),
    soon: open.filter((t) => t.dueDate && t.dueDate > today),
    anytime: open.filter((t) => !t.dueDate),
    done: todos.filter((t) => t.done),
  };
}

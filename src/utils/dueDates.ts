import type { TodoItem } from '../types/workspace';
import { clockText } from './clock.ts';

/** A calendar day in the person's own time zone, as YYYY-MM-DD. */
export function dayKey(date = new Date(), addDays = 0): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The Monday that comes next, on a Monday the one after. */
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

/** The day, and the time when there is one: "Tomorrow, 15:00". */
export function whenLabel(task: Pick<TodoItem, 'dueDate' | 'dueTime'>, lang: 'en' | 'id' = 'en', now = new Date()): string {
  if (!task.dueDate) return '';
  return dueLabel(task.dueDate, now, lang) + (task.dueTime ? `, ${clockText(task.dueTime, lang)}` : '');
}

/** The moment a task with a time is due, on this device's clock. */
export function dueMoment(task: Pick<TodoItem, 'dueDate' | 'dueTime'>): number | null {
  if (!task.dueDate || !task.dueTime) return null;
  const [y, m, d] = task.dueDate.split('-').map(Number);
  const [h, min] = task.dueTime.split(':').map(Number);
  const at = new Date(y, m - 1, d, h, min).getTime();
  return Number.isFinite(at) ? at : null;
}

const RANK = { high: 0, medium: 1, low: 2 };

export function groupTodos(todos: TodoItem[], now = new Date()) {
  const today = dayKey(now);
  const open = todos
    .filter((t) => !t.done)
    .sort((a, b) =>
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
      // Within a day, what has a time comes first, in the order of the day.
      (a.dueTime || '99').localeCompare(b.dueTime || '99') ||
      RANK[a.priority] - RANK[b.priority] || b.createdAt - a.createdAt);
  return {
    late: open.filter((t) => t.dueDate && t.dueDate < today),
    today: open.filter((t) => t.dueDate === today),
    soon: open.filter((t) => t.dueDate && t.dueDate > today),
    anytime: open.filter((t) => !t.dueDate),
    done: todos.filter((t) => t.done),
  };
}

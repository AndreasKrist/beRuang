import type { TodoItem } from '../types/workspace';
import { dueMoment } from './dueDates.ts';

/*
 * Reminders while the app is open: a message in the app, and a notification of the browser when that is allowed.
 * What has been said is remembered on this device, so several tabs say it once.
 */

const SEEN_KEY = 'beruang:reminded';
const ASKED_KEY = 'beruang:asked-reminders';
/** Someone who opens the app a bit late still hears about it. After this it is simply late. */
export const LATE_MS = 60 * 60_000;

const keyOf = (todo: TodoItem) => `${todo.id}@${todo.dueDate}T${todo.dueTime}`;

/** Open tasks whose time has come and that nobody was told about yet. */
export function dueNow(todos: TodoItem[], seen: string[], now = Date.now()): TodoItem[] {
  const told = new Set(seen);
  return todos.filter((t) => {
    if (t.done) return false;
    const at = dueMoment(t);
    // A time that had already passed when the task was made is no surprise.
    return at !== null && at <= now && now - at < LATE_MS && at > t.createdAt && !told.has(keyOf(t));
  }).sort((a, b) => dueMoment(a)! - dueMoment(b)!);
}

const readSeen = (): string[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
};

/** The tasks to speak up about now. Asking marks them as told. */
export function takeReminders(todos: TodoItem[]): TodoItem[] {
  const seen = readSeen();
  const due = dueNow(todos, seen);
  if (due.length) {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...due.map(keyOf)].slice(-200)));
    } catch {
      return []; // Without storage it would be said again and again.
    }
  }
  return due;
}

/** Asks for notifications once, right when someone gives a task a time for the first time. Must run in a click or key press. */
export function askToRemind(): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default' || localStorage.getItem(ASKED_KEY)) return;
    localStorage.setItem(ASKED_KEY, '1');
    void Notification.requestPermission();
  } catch {
    // The message in the app still comes.
  }
}

export function notify(title: string, body: string, tag: string, onClick: () => void): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const note = new Notification(title, { body, tag, icon: '/icon-512.png' });
    note.onclick = () => { window.focus(); onClick(); note.close(); };
  } catch {
    // Phones only let a service worker show them.
  }
}

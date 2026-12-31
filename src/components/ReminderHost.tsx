import { useEffect, useRef } from 'react';
import { useLanguage, useT } from '../i18n/translations';
import type { ShowToast, TodoItem } from '../types/workspace';
import { clockText } from '../utils/clock';
import { plainTitle } from '../utils/plainTitle';
import { notify, takeReminders } from '../utils/reminders';

/** Speaks up when a task with a time is due, wherever in the app someone is. */
export function ReminderHost({ todos, onOpen, onToast }: { todos: TodoItem[]; onOpen: (todo: TodoItem) => void; onToast: ShowToast }) {
  const tr = useT();
  const [lang] = useLanguage();
  const latest = useRef({ todos, onOpen, onToast, tr, lang });
  latest.current = { todos, onOpen, onToast, tr, lang };
  useEffect(() => {
    const look = () => {
      const now = latest.current;
      const due = takeReminders(now.todos);
      if (!due.length) return;
      const open = () => latest.current.onOpen(due[0]);
      for (const t of due) notify(plainTitle(t.title), now.tr('tasks.dueNowAt', { time: clockText(t.dueTime!, now.lang) }), t.id, () => latest.current.onOpen(t));
      now.onToast(due.length === 1
        ? now.tr('tasks.dueNow', { time: clockText(due[0].dueTime!, now.lang), title: plainTitle(due[0].title) })
        : now.tr('tasks.dueNowMany', { count: due.length }), open, now.tr('settings.openImage'));
    };
    const first = window.setTimeout(look, 1500);
    const timer = window.setInterval(look, 15_000);
    // Timers sleep in the background, and so do laptops.
    const onVisible = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return null;
}

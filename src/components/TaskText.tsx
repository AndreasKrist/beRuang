import React, { useMemo, useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import type { TodoPriority } from '../types/workspace';
import { whenLabel } from '../utils/dueDates';
import { repeatLabel } from '../utils/repeat';
import { readTask, type KeepWords, type TaskGuess } from '../utils/taskText';
import type { Timing } from '../utils/timing';

const FIELDS = ['dueDate', 'dueTime', 'repeat'] as const;
/** A task as it will be saved, with how important it is. */
export type NewTask = TaskGuess & { priority: TodoPriority };

/**
 * A line for a new task that reads the day, time and repeat out of the words. What someone chooses with the buttons
 * counts more, and one click leaves the words alone again.
 */
export function useTaskText() {
  const [text, setWords] = useState('');
  const [keep, setKeep] = useState<KeepWords & { all?: boolean }>({});
  const [own, setOwn] = useState<Timing>({});
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const guess = useMemo(() => (keep.all ? null : readTask(text, new Date(), keep)), [text, keep]);
  // "at 3" says nothing about the day.
  const dayRead = useMemo(() => Boolean(guess && readTask(text, new Date(), { time: true, repeat: true })?.dueDate), [guess, text]);
  const timing: Timing = { followed: own.dueDate ? own.followed : !dayRead, dueDate: own.dueDate ?? guess?.dueDate, dueTime: own.dueTime ?? guess?.dueTime, repeat: own.repeat ?? guess?.repeat };
  return {
    text,
    guess,
    timing,
    /** Which of it was only read out of the words. */
    guessed: Object.fromEntries(FIELDS.map((f) => [f, guess?.[f] !== undefined && own[f] === undefined])),
    setTiming: (next: Timing) => {
      const mine = { ...own, followed: next.followed };
      for (const f of FIELDS) {
        if (next[f] === timing[f]) continue;
        if (next[f]) mine[f] = next[f];
        else delete mine[f];
      }
      setOwn(mine);
      // Taken off, so the words stay as they were typed. Without a day there is nothing left to read.
      if (!next.dueDate && guess) setKeep({ all: true });
      else setKeep({ ...keep, time: keep.time || (!next.dueTime && Boolean(guess?.dueTime)), repeat: keep.repeat || (!next.repeat && Boolean(guess?.repeat)) });
    },
    priority,
    setPriority,
    /** An empty line starts over, so the next task is read again. */
    setText: (next: string) => { setWords(next); if (!next.trim()) setKeep({}); },
    keepWords: () => setKeep({ all: true }),
    /** The task as it would be saved now. */
    task: { title: guess?.title ?? text.trim(), dueDate: timing.dueDate, dueTime: timing.dueTime, repeat: timing.repeat, priority } as NewTask,
    clear: () => { setWords(''); setKeep({}); setOwn({}); setPriority('medium'); },
  };
}

/** "Tomorrow, 15:00 · Every Monday" */
export function taskWhen(task: Timing, lang: 'en' | 'id'): string {
  return [whenLabel(task, lang), task.repeat ? repeatLabel(task.repeat, lang) : ''].filter(Boolean).join(' · ');
}

export function TaskGuessLine({ guess, onKeepWords }: { guess: TaskGuess | null; onKeepWords: () => void }) {
  const tr = useT();
  const [lang] = useLanguage();
  return (
    <div className="task-guess" role="status">
      {guess && (
        <>
          <CalendarClock size={15} aria-hidden="true" />
          <span><strong>{taskWhen(guess, lang)}</strong> {guess.title}</span>
          <button type="button" className="icon-btn" aria-label={tr('tasks.keepWords')} title={tr('tasks.keepWords')} onClick={onKeepWords}>
            <X size={15} />
          </button>
        </>
      )}
    </div>
  );
}

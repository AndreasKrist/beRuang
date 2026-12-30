import React, { useMemo, useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import type { TodoItem } from '../types/workspace';
import { whenLabel } from '../utils/dueDates';
import { repeatLabel } from '../utils/repeat';
import { readTask, type TaskGuess } from '../utils/taskText';

/** A line for a new task that reads the day, time and repeat out of the words. One click takes a wrong guess back. */
export function useTaskText() {
  const [text, setWords] = useState('');
  const [plain, setPlain] = useState(false);
  const guess = useMemo(() => (plain ? null : readTask(text)), [text, plain]);
  return {
    text,
    guess,
    /** An empty line starts over, so the next task is read again. */
    setText: (next: string) => { setWords(next); if (!next.trim()) setPlain(false); },
    keepWords: () => setPlain(true),
    /** The task as it would be saved now. */
    task: (guess ?? { title: text.trim() }) as TaskGuess,
    clear: () => { setWords(''); setPlain(false); },
  };
}

/** "Tomorrow, 15:00 · Every Monday" */
export function taskWhen(task: Pick<TodoItem, 'dueDate' | 'dueTime' | 'repeat'>, lang: 'en' | 'id'): string {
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

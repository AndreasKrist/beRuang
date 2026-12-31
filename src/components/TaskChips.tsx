import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Check, ChevronLeft, ChevronRight, Clock, Flag, Repeat, X } from 'lucide-react';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import type { TodoPriority } from '../types/workspace';
import { clockText, readClock, twelveHours } from '../utils/clock';
import { dayKey, dueLabel, nextMonday } from '../utils/dueDates';
import { askToRemind } from '../utils/reminders';
import { cleanRepeat, repeatDays, repeatLabel, weekdayName } from '../utils/repeat';
import { clockNow, withDay, withRepeat, withTime, type Timing } from '../utils/timing';
import { Popover } from './Popover';

/* The day, time, repeat and importance of a task: the same chips for a new task and for one that is there already. */

export const PRIORITIES: [TodoPriority, TranslationKey][] = [['high', 'tasks.important'], ['medium', 'tasks.normal'], ['low', 'tasks.canWait']];

interface ChipProps {
  icon?: React.ReactNode;
  text: string;
  on: boolean;
  /** Said instead of the text. */
  label?: string;
  onPress: () => void;
  /** The little cross on it. */
  onClear?: () => void;
  clearLabel?: string;
  /** What it opens. */
  children?: (button: React.RefObject<HTMLButtonElement | null>) => React.ReactNode;
  open?: boolean;
}

function Chip({ icon, text, on, label, onPress, onClear, clearLabel, children, open }: ChipProps) {
  const button = useRef<HTMLButtonElement>(null);
  const clear = on && onClear;
  return (
    <span className={`chip ${on ? 'is-on' : ''} ${clear ? 'has-clear' : ''}`}>
      <button ref={button} type="button" className={`choice ${on ? 'is-on' : ''}`} aria-label={label}
        {...(children ? { 'aria-haspopup': 'dialog' as const, 'aria-expanded': Boolean(open) } : { 'aria-pressed': on })} onClick={onPress}>
        {icon}<span>{text}</span>
      </button>
      {clear && (
        <button type="button" className="chip__clear" aria-label={clearLabel} title={clearLabel} onClick={() => { onClear(); button.current?.focus({ preventScroll: true }); }}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
      {children?.(button)}
    </span>
  );
}

/** A time to type, in the same words as everywhere else. It counts once someone is done with it. */
export function TimeField({ value, onChange, ...props }: { value: string | undefined; onChange: (time: string | undefined) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [lang] = useLanguage();
  const [draft, setDraft] = useState<string | null>(null);
  const wrong = draft !== null && draft.trim() !== '' && !readClock(draft);
  const save = () => {
    if (draft === null) return;
    setDraft(null);
    const next = draft.trim() ? readClock(draft) : undefined;
    if (next !== null && next !== value) onChange(next);
  };
  // Closing the window around it is also being done.
  const last = useRef(save);
  last.current = save;
  useEffect(() => () => last.current(), []);
  return (
    <input {...props} type="text" autoComplete="off" className="field-input time-field" maxLength={12} inputMode={twelveHours(lang) ? 'text' : 'numeric'} placeholder={clockText('15:00', lang)}
      aria-invalid={wrong || undefined}
      value={draft ?? (value ? clockText(value, lang) : '')}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }} />
  );
}

function DayPanel({ timing, onDay, onTime, onDone }: { timing: Timing; onDay: (day: string | undefined) => void; onTime: (time: string | undefined) => void; onDone: () => void }) {
  const tr = useT();
  const [lang] = useLanguage();
  const value = timing.dueDate;
  const [month, setMonth] = useState(() => { const d = value ? new Date(`${value}T12:00:00`) : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const go = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const pick = (day: string) => { onDay(day); const [y, m] = day.split('-').map(Number); setMonth(new Date(y, m - 1, 1)); };
  const quick = ([['tasks.today', dayKey()], ['tasks.tomorrow', dayKey(new Date(), 1)], ['tasks.nextMonday', nextMonday()], ['tasks.nextWeek', dayKey(new Date(), 7)]] as [TranslationKey, string][])
    .filter(([, day], i, all) => all.findIndex(([, other]) => other === day) === i);
  return (
    <>
      <div className="day-quick">
        {quick.map(([key, day]) => (
          <button key={key} type="button" className="choice" aria-pressed={value === day} onClick={() => pick(day)}>
            <span>{tr(key)}</span>{(key === 'tasks.nextMonday' || key === 'tasks.nextWeek') && <small>{new Date(`${day}T12:00:00`).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { weekday: key === 'tasks.nextWeek' ? 'short' : undefined, day: 'numeric', month: 'short' })}</small>}
          </button>
        ))}
      </div>
      <div className="day-month">
        <button type="button" className="icon-btn" aria-label={tr('aria.prevMonth')} onClick={() => go(-1)}><ChevronLeft size={20} /></button>
        <strong aria-live="polite">{month.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { month: 'long', year: 'numeric' })}</strong>
        <button type="button" className="icon-btn" aria-label={tr('aria.nextMonth')} onClick={() => go(1)}><ChevronRight size={20} /></button>
      </div>
      <div className="date-grid">
        {(lang === 'id' ? ['Sn', 'Sl', 'Rb', 'Km', 'Jm', 'Sb', 'Mg'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']).map((name) => <span key={name}>{name}</span>)}
        {Array.from({ length: count }, (_, i) => {
          const day = dayKey(month, i);
          return (
            <button key={day} type="button" aria-label={day} aria-pressed={day === value} aria-current={day === dayKey() ? 'date' : undefined}
              style={i === 0 ? { gridColumnStart: ((month.getDay() + 6) % 7) + 1 } : undefined} onClick={() => pick(day)}>{i + 1}</button>
          );
        })}
      </div>
      <div className="day-time">
        <label>
          <span>{tr('tasks.timeOptional')}</span>
          <TimeField value={timing.dueTime} onChange={onTime} />
        </label>
        {timing.dueTime && <button type="button" className="icon-btn" aria-label={tr('tasks.clearTime')} title={tr('tasks.clearTime')} onClick={() => onTime(undefined)}><X size={16} /></button>}
      </div>
      <div className="popover__foot">
        <button type="button" className="btn btn--ghost btn--sm" disabled={!value} onClick={() => { onDay(undefined); onDone(); }}>{tr('tasks.clearDate')}</button>
        <button type="button" className="btn btn--primary btn--sm" onClick={onDone}>{tr('common.done')}</button>
      </div>
    </>
  );
}

const TIMES = ['08:00', '09:00', '10:00', '12:00', '13:00', '15:00', '17:00', '19:00', '21:00'];

function RepeatPanel({ timing, onRepeat, onDone }: { timing: Timing; onRepeat: (repeat: string | undefined) => void; onDone: () => void }) {
  const tr = useT();
  const [lang] = useLanguage();
  const now = timing.repeat;
  const days = now ? repeatDays(now) : [];
  const monthly = now?.startsWith('monthly') ? now : `monthly:${Number((timing.dueDate ?? dayKey()).slice(8))}`;
  return (
    <>
      <div className="choice-list">
        {([[undefined, tr('tasks.repeatNone')], ...['daily', 'weekdays', monthly].map((r) => [r, repeatLabel(r, lang)])] as [string | undefined, string][]).map(([repeat, label]) => (
          <button key={label} type="button" aria-pressed={now === repeat} onClick={() => { onRepeat(repeat); onDone(); }}>
            <span>{label}</span>{now === repeat && <Check size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className="day-names" role="group" aria-label={tr('tasks.repeatOn')}>
        <span aria-hidden="true">{tr('tasks.repeatOn')}</span>
        <div>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = days.includes(d);
            const next = on ? days.filter((x) => x !== d) : [...days, d];
            return (
              <button key={d} type="button" className="choice" aria-pressed={on} aria-label={weekdayName(d, lang)}
                onClick={() => onRepeat(next.length ? cleanRepeat(`weekly:${next.join(',')}`) ?? undefined : undefined)}>
                {weekdayName(d, lang).slice(0, 3)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="popover__foot"><button type="button" className="btn btn--primary btn--sm" onClick={onDone}>{tr('common.done')}</button></div>
    </>
  );
}

type Field = keyof Timing;
interface TimingProps {
  timing: Timing;
  onChange: (next: Timing) => void;
  /** Which of it was only read out of the words. */
  guessed?: Partial<Record<Field, boolean>>;
}

/** Today, Tomorrow and any other day. */
export function DayChips({ timing, onChange, guessed }: TimingProps) {
  const tr = useT();
  const [lang] = useLanguage();
  const [open, setOpen] = useState(false);
  const value = timing.dueDate;
  const quick: [TranslationKey, string][] = [['tasks.today', dayKey()], ['tasks.tomorrow', dayKey(new Date(), 1)]];
  const other = Boolean(value && !quick.some(([, day]) => day === value));
  const clear = { onClear: () => onChange(withDay(timing, undefined)), clearLabel: tr(guessed?.dueDate ? 'tasks.keepWords' : 'tasks.clearDate') };
  const label = other ? dueLabel(value!, new Date(), lang) : tr('tasks.pickDay');
  return (
    <div className="chip-group" role="group" aria-label={tr('tasks.dueDate')}>
      {quick.map(([key, day]) => (
        <Chip key={key} text={tr(key)} on={value === day} onPress={() => onChange(withDay(timing, value === day ? undefined : day))} {...(guessed?.dueDate ? clear : {})} />
      ))}
      <Chip icon={<Calendar size={15} aria-hidden="true" />} text={label} label={other ? `${tr('tasks.dueDate')} ${label}` : tr('tasks.pickDayLabel')} on={other} open={open} onPress={() => setOpen(!open)} {...clear}>
        {(button) => open && (
          <Popover anchor={button} label={tr('tasks.dueDate')} className="popover--day" onClose={() => setOpen(false)}>
            <DayPanel timing={timing} onDay={(day) => onChange(withDay(timing, day))} onTime={(time) => { if (time) askToRemind(); onChange(withTime(timing, time, dayKey(), clockNow())); }} onDone={() => { setOpen(false); button.current?.focus({ preventScroll: true }); }} />
          </Popover>
        )}
      </Chip>
    </div>
  );
}

export function TimeChip({ timing, onChange, guessed }: TimingProps) {
  const tr = useT();
  const [lang] = useLanguage();
  const [open, setOpen] = useState(false);
  const value = timing.dueTime;
  const set = (time: string | undefined) => { if (time) askToRemind(); onChange(withTime(timing, time, dayKey(), clockNow())); };
  return (
    <Chip icon={<Clock size={15} aria-hidden="true" />} text={value ? clockText(value, lang) : tr('tasks.time')} label={value ? `${tr('tasks.time')} ${clockText(value, lang)}` : undefined}
      on={Boolean(value)} open={open} onPress={() => setOpen(!open)} onClear={() => set(undefined)} clearLabel={tr(guessed?.dueTime ? 'tasks.keepWords' : 'tasks.clearTime')}>
      {(button) => open && (
        <Popover anchor={button} label={tr('tasks.time')} className="popover--time" onClose={() => setOpen(false)}>
          <TimeField value={value} aria-label={tr('tasks.time')} onChange={set} />
          <div className="time-list">
            {TIMES.map((time) => (
              <button key={time} type="button" className="choice" aria-pressed={value === time} onClick={() => { set(time); setOpen(false); button.current?.focus({ preventScroll: true }); }}>{clockText(time, lang)}</button>
            ))}
          </div>
        </Popover>
      )}
    </Chip>
  );
}

export function RepeatChip({ timing, onChange, guessed, none }: TimingProps & { /** What it says when it doesn't come back. */ none?: string }) {
  const tr = useT();
  const [lang] = useLanguage();
  const [open, setOpen] = useState(false);
  const value = timing.repeat;
  const set = (repeat: string | undefined) => onChange(withRepeat(timing, repeat, dayKey()));
  return (
    <Chip icon={<Repeat size={15} aria-hidden="true" />} text={value ? repeatLabel(value, lang) : none ?? tr('tasks.repeat')} label={value || none ? `${tr('tasks.repeat')}: ${value ? repeatLabel(value, lang) : none}` : undefined}
      on={Boolean(value)} open={open} onPress={() => setOpen(!open)} onClear={() => set(undefined)} clearLabel={tr(guessed?.repeat ? 'tasks.keepWords' : 'tasks.clearRepeat')}>
      {(button) => open && (
        <Popover anchor={button} label={tr('tasks.repeat')} className="popover--repeat" focus="[aria-pressed=true]" onClose={() => setOpen(false)}>
          <RepeatPanel timing={timing} onRepeat={set} onDone={() => { setOpen(false); button.current?.focus({ preventScroll: true }); }} />
        </Popover>
      )}
    </Chip>
  );
}

export function PriorityChip({ value, onChange }: { value: TodoPriority; onChange: (priority: TodoPriority) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const label = tr(PRIORITIES.find(([id]) => id === value)![1]);
  const on = value !== 'medium';
  return (
    <Chip icon={<Flag size={15} aria-hidden="true" />} text={on ? label : tr('tasks.priority')} label={`${tr('tasks.priority')}: ${label}`} on={on} open={open} onPress={() => setOpen(!open)}
      onClear={() => onChange('medium')} clearLabel={tr('tasks.clearPriority')}>
      {(button) => open && (
        <Popover anchor={button} label={tr('tasks.priority')} focus="[aria-pressed=true]" onClose={() => setOpen(false)}>
          <div className="choice-list">
            {PRIORITIES.map(([id, key]) => (
              <button key={id} type="button" aria-pressed={value === id} onClick={() => { onChange(id); setOpen(false); button.current?.focus({ preventScroll: true }); }}>
                <span className={`priority-dot priority-dot--${id}`} aria-hidden="true" /><span>{tr(key)}</span>{value === id && <Check size={18} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </Chip>
  );
}

/** Everything about a new task in one place, lit up as soon as it is read out of the words. */
export function TaskChips({ timing, priority, guessed, said, onChange, onPriority }: TimingProps & { priority: TodoPriority; said: string; onPriority: (priority: TodoPriority) => void }) {
  return (
    <div className="task-chips">
      <DayChips timing={timing} onChange={onChange} guessed={guessed} />
      <div className="chip-group">
        <TimeChip timing={timing} onChange={onChange} guessed={guessed} />
        <RepeatChip timing={timing} onChange={onChange} guessed={guessed} />
        <PriorityChip value={priority} onChange={onPriority} />
      </div>
      <span className="sr-only" role="status">{said}</span>
    </div>
  );
}

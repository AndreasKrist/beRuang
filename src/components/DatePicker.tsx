import React, { useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { dayKey, dueLabel } from '../utils/dueDates';
import { useLanguage, useT } from '../i18n/translations';
import { StudioDialog } from './StudioDialog';

interface Props {
  value: string;
  onChange: (date: string) => void;
  custom: boolean;
}

export function DatePicker({ value, onChange, custom }: Props) {
  const tr = useT();
  const [lang] = useLanguage();
  const [month, setMonth] = useState<Date | null>(null);
  const close = () => setMonth(null);
  const choose = (date: string) => { onChange(date); close(); };
  const year = month?.getFullYear() ?? 0;
  const index = month?.getMonth() ?? 0;
  const first = new Date(year, index, 1);
  const count = new Date(year, index + 1, 0).getDate();
  const days = lang === 'id' ? ['Sn', 'Sl', 'Rb', 'Km', 'Jm', 'Sb', 'Mg'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  return (
    <>
      <button type="button" className={'choice' + (custom ? ' is-on' : '')}
        aria-haspopup="dialog" aria-expanded={!!month}
        aria-label={custom ? `${tr('tasks.dueDate')} ${dueLabel(value, new Date(), lang)}` : tr('tasks.date')}
        onClick={() => setMonth(value ? new Date(value + 'T12:00:00') : new Date())}>
        <Calendar size={15} aria-hidden />{custom ? dueLabel(value, new Date(), lang) : tr('tasks.date')}
      </button>
      {month && (
        <StudioDialog className="note-sheet" aria-label={tr('tasks.dueDate')} onCancel={close}
          onClick={event => { if (event.target === event.currentTarget) close(); }}>
          <div className="note-sheet-content">
            <header>
              <h3>{tr('tasks.dueDate')}</h3>
              <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={close}><X size={20} /></button>
            </header>
            <header>
              <button type="button" className="icon-btn" aria-label={tr('aria.prevMonth')}
                onClick={() => setMonth(new Date(year, index - 1, 1))}><ChevronLeft /></button>
              <strong aria-live="polite">{first.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { month: 'long', year: 'numeric' })}</strong>
              <button type="button" className="icon-btn" aria-label={tr('aria.nextMonth')}
                onClick={() => setMonth(new Date(year, index + 1, 1))}><ChevronRight /></button>
            </header>
            <div className="date-grid">
              {days.map(day => <span key={day}>{day}</span>)}
              {Array.from({ length: count }, (_, i) => {
                const date = dayKey(first, i);
                return (
                  <button type="button" key={date} aria-label={date} aria-pressed={date === value}
                    aria-current={date === dayKey() ? 'date' : undefined}
                    style={i === 0 ? { gridColumnStart: (first.getDay() + 6) % 7 + 1 } : undefined}
                    onClick={() => choose(date)}>{i + 1}</button>
                );
              })}
            </div>
            <div className="confirm-actions">
              <button type="button" className="btn btn--ghost" onClick={() => choose('')}>{tr('tasks.clearDate')}</button>
              <button type="button" className="btn btn--secondary" onClick={() => choose(dayKey())}>{tr('tasks.today')}</button>
            </div>
          </div>
        </StudioDialog>
      )}
    </>
  );
}

import React, { useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { dayKey, dueLabel } from '../utils/dueDates';
import { StudioDialog } from './StudioDialog';

interface Props {
  value: string;
  onChange: (date: string) => void;
  custom: boolean;
}

export function DatePicker({ value, onChange, custom }: Props) {
  const [month, setMonth] = useState<Date | null>(null);
  const close = () => setMonth(null);
  const choose = (date: string) => { onChange(date); close(); };
  const year = month?.getFullYear() ?? 0;
  const index = month?.getMonth() ?? 0;
  const first = new Date(year, index, 1);
  const count = new Date(year, index + 1, 0).getDate();
  return (
    <>
      <button type="button" className={'choice' + (custom ? ' is-on' : '')}
        aria-haspopup="dialog" aria-expanded={!!month} aria-label={value ? 'Due ' + dueLabel(value) : 'Pick a date'}
        onClick={() => setMonth(value ? new Date(value + 'T12:00:00') : new Date())}>
        <Calendar size={15} aria-hidden />{custom ? dueLabel(value) : 'Date'}
      </button>
      {month && (
        <StudioDialog className="note-sheet" aria-label="Pick a date" onCancel={close}
          onClick={event => { if (event.target === event.currentTarget) close(); }}>
          <div className="note-sheet-content">
            <header>
              <h3>Due date</h3>
              <button type="button" className="icon-btn" aria-label="Close" onClick={close}><X size={20} /></button>
            </header>
            <header>
              <button type="button" className="icon-btn" aria-label="Previous month"
                onClick={() => setMonth(new Date(year, index - 1, 1))}><ChevronLeft /></button>
              <strong aria-live="polite">{first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</strong>
              <button type="button" className="icon-btn" aria-label="Next month"
                onClick={() => setMonth(new Date(year, index + 1, 1))}><ChevronRight /></button>
            </header>
            <div className="date-grid">
              {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(day => <span key={day}>{day}</span>)}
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
              <button type="button" className="btn btn--ghost" onClick={() => choose('')}>Clear date</button>
              <button type="button" className="btn btn--secondary" onClick={() => choose(dayKey())}>Today</button>
            </div>
          </div>
        </StudioDialog>
      )}
    </>
  );
}

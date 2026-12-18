import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { StudioDialog } from './StudioDialog';
import { useT } from '../i18n/translations';

type Option = { value: string; label: string; group?: string };
interface Props {
  'aria-label': string;
  className?: string;
  disabled?: boolean;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}

/** A searchable choice sheet so long titles stay readable on phones. */
export function StudioSelect({ 'aria-label': label, className = 'field-select', disabled, value, options, onChange }: Props) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const selected = options.find(item => item.value === value) ?? options[0];
  const filter = query.trim().toLowerCase();
  const shown = filter ? options.filter(item => item.label.toLowerCase().includes(filter)) : options;
  const close = () => { setOpen(false); setQuery(''); };
  useLayoutEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  }, [open]);
  return (
    <>
      <button type="button" className={'studio-select ' + className} disabled={disabled}
        aria-label={label + (selected ? ', ' + selected.label : '')} aria-haspopup="dialog"
        aria-expanded={open} title={selected?.label} onClick={() => setOpen(true)}>
        <span>{selected?.label ?? label}</span><ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <StudioDialog className="note-sheet choice-sheet" aria-label={label} onCancel={close}
          onClick={event => {
            event.stopPropagation();
            if (event.target === event.currentTarget) close();
          }}
          onKeyDown={event => {
            const buttons = Array.from(list.current?.querySelectorAll('button') ?? []);
            const current = buttons.indexOf(event.target as HTMLButtonElement);
            if (!buttons.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = event.key === 'ArrowDown' ? current + 1 : current < 0 ? -1 : current - 1;
              buttons[(next + buttons.length) % buttons.length].focus();
            } else if (current >= 0 && (event.key === 'Home' || event.key === 'End')) {
              event.preventDefault();
              buttons[event.key === 'Home' ? 0 : buttons.length - 1].focus();
            }
          }}>
          <div className="note-sheet-content">
            <header>
              <h3>{label}</h3>
              <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={close}><X size={20} /></button>
            </header>
            {options.length > 7 && (
              <input className="field-input" type="search" aria-label={tr('aria.searchOptions')} placeholder={tr('aria.searchPlaceholder')}
                value={query} onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    list.current?.querySelector('button')?.click();
                  }
                }} />
            )}
            <div ref={list} className="choice-sheet__list">
              {shown.map((item, i) => (
                <React.Fragment key={item.value}>
                  {item.group && item.group !== shown[i - 1]?.group && <h4>{item.group}</h4>}
                  <button type="button" aria-pressed={item.value === value}
                    onClick={() => { close(); onChange(item.value); }}>
                    <span>{item.label}</span>{item.value === value && <Check size={18} />}
                  </button>
                </React.Fragment>
              ))}
              {!shown.length && <p className="muted-hint" role="status">{tr('aria.noMatches')}</p>}
            </div>
          </div>
        </StudioDialog>
      )}
    </>
  );
}

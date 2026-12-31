import React, { useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useT } from '../i18n/translations';
import { Popover } from './Popover';

type Option = { value: string; label: string; group?: string };
interface Props {
  'aria-label': string;
  className?: string;
  disabled?: boolean;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}

/** A choice with a search field, so long titles stay readable on phones. */
export function StudioSelect({ 'aria-label': label, className = 'field-select', disabled, value, options, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const selected = options.find(item => item.value === value) ?? options[0];
  return (
    <>
      <button ref={button} type="button" className={'studio-select ' + className} disabled={disabled}
        aria-label={label + (selected ? ', ' + selected.label : '')} aria-haspopup="dialog"
        aria-expanded={open} title={selected?.label} onClick={() => setOpen(!open)}>
        <span>{selected?.label ?? label}</span><ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <Popover anchor={button} label={label} className="choice-sheet" focus="[aria-pressed=true]" onClose={() => setOpen(false)}>
          <Choices value={value} options={options} onChoose={(next) => { setOpen(false); button.current?.focus({ preventScroll: true }); onChange(next); }} />
        </Popover>
      )}
    </>
  );
}

function Choices({ value, options, onChoose }: Pick<Props, 'value' | 'options'> & { onChoose: (value: string) => void }) {
  const tr = useT();
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const filter = query.trim().toLowerCase();
  const shown = filter ? options.filter(item => item.label.toLowerCase().includes(filter)) : options;
  return (
    <div className="choice-sheet__body" onKeyDown={event => {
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
            <button type="button" aria-pressed={item.value === value} onClick={() => onChoose(item.value)}>
              <span>{item.label}</span>{item.value === value && <Check size={18} />}
            </button>
          </React.Fragment>
        ))}
        {!shown.length && <p className="muted-hint" role="status">{tr('aria.noMatches')}</p>}
      </div>
    </div>
  );
}

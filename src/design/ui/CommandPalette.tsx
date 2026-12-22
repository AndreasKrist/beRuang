import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useSay } from '../strings';
import { focusCanvas } from './controls';

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  keys?: string;
  /** Other words people may search for. */
  find?: string;
  disabled?: boolean;
  run: () => void;
}

interface Props {
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPalette({ commands, onClose }: Props) {
  const say = useSay();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = commands.filter((c) => !c.disabled);
    if (!q) return list;
    return list.filter((c) => `${c.label} ${c.group} ${c.keys ?? ''} ${c.find ?? ''}`.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => { setIndex(0); }, [query]);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
    focusCanvas();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      focusCanvas();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(filtered[index]);
    }
  };

  return (
    <div className="de-cmd-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) { onClose(); focusCanvas(); } }}>
      <div className="de-cmd" role="dialog" aria-modal="true" aria-label={say('quickActions')} onKeyDown={onKeyDown}>
        <div className="de-cmd__input">
          <Search size={15} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder={say('quickActionsHint')}
            aria-label={say('quickActions')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul className="de-cmd__list" role="listbox">
          {filtered.length === 0 ? (
            <li className="de-cmd__empty">{say('noCommands')}</li>
          ) : (
            filtered.slice(0, 40).map((cmd, i) => (
              <li key={cmd.id} role="option" aria-selected={i === index}>
                <button
                  type="button"
                  className={i === index ? 'is-active' : undefined}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => execute(cmd)}
                >
                  <span className="de-cmd__label">
                    <strong>{cmd.label}</strong>
                    <small>{cmd.group}</small>
                  </span>
                  {cmd.keys && <kbd>{cmd.keys}</kbd>}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}

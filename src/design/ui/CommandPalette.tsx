import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useSay } from '../strings';
import { focusCanvas } from './controls';
import { useModal } from './modal';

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
  /** Everything there is, by category, to look through instead of to type. */
  browse?: boolean;
  /** To pick one thing from a list instead of running a command: what for, and what to type. */
  title?: string;
  hint?: string;
}

export function CommandPalette({ commands, onClose, browse, title, hint }: Props) {
  const say = useSay();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [group, setGroup] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => [...new Set(commands.map((c) => c.group))], [commands]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // What can't be used right now is shown in the overview, so people learn that it exists.
    const all = browse ? commands.filter((c) => !group || c.group === group) : commands.filter((c) => !c.disabled);
    const list = browse ? groups.flatMap((g) => all.filter((c) => c.group === g)) : all;
    if (!q) return list;
    return list.filter((c) => `${c.label} ${c.group} ${c.keys ?? ''} ${c.find ?? ''}`.toLowerCase().includes(q));
  }, [commands, query, browse, group, groups]);

  useEffect(() => { setIndex(0); }, [query]);
  const box = useRef<HTMLDivElement>(null);
  useModal(box, onClose);
  const list = useRef<HTMLDivElement>(null);
  // Only the arrow keys scroll: under the mouse, the list has to stay still.
  const follow = () => requestAnimationFrame(() => list.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }));

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd || cmd.disabled) return;
    onClose();
    cmd.run();
    focusCanvas();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      follow();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      follow();
    } else if (e.key === 'Enter' && e.target === inputRef.current) {
      e.preventDefault();
      execute(filtered[index]);
    }
  };

  return (
    <div className="de-cmd-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className={`de-cmd${browse ? ' de-cmd--browse' : ''}`} role="dialog" aria-modal="true" aria-label={title ?? say(browse ? 'allTools' : 'quickActions')} onKeyDown={onKeyDown}>
        {title && <h2 className="de-cmd__title">{title}</h2>}
        <div className="de-cmd__input">
          <Search size={15} aria-hidden="true" />
          <input
            ref={inputRef}
            data-first
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="de-cmd-list"
            aria-activedescendant={filtered[index] ? `de-cmd-${filtered[index].id}` : undefined}
            value={query}
            placeholder={hint ?? say(browse ? 'allToolsHint' : 'quickActionsHint')}
            aria-label={title ?? say('quickActions')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {browse && (
          <div className="de-pills" role="group" aria-label={say('categories')}>
            <button type="button" aria-pressed={!group} onClick={() => setGroup(null)}>{say('allCategories')}</button>
            {groups.map((g) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(group === g ? null : g)}>{g}</button>)}
          </div>
        )}
        <div ref={list} id="de-cmd-list" className="de-cmd__list" role="listbox" tabIndex={-1} aria-label={title ?? say(browse ? 'allTools' : 'quickActions')}>
          {filtered.slice(0, browse || title ? 400 : 40).map((cmd, i, all) => (
            <React.Fragment key={cmd.id}>
              {browse && cmd.group !== all[i - 1]?.group && <div className="de-cmd__group" role="presentation">{cmd.group}</div>}
              <div
                id={`de-cmd-${cmd.id}`} role="option" aria-selected={i === index} aria-disabled={cmd.disabled || undefined}
                className={`de-cmd__item${i === index ? ' is-active' : ''}`} onMouseEnter={() => setIndex(i)} onClick={() => execute(cmd)}
              >
                <span className="de-cmd__label">
                  <strong>{cmd.label}</strong>
                  <small>{cmd.group}</small>
                </span>
                {cmd.keys && <kbd>{cmd.keys}</kbd>}
              </div>
            </React.Fragment>
          ))}
        </div>
        {filtered.length === 0 && <p className="de-cmd__empty" role="status">{say('noCommands')}</p>}
      </div>
    </div>
  );
}

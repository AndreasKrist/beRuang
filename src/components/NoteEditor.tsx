import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, CheckCheck, ChevronDown, Ellipsis, GripVertical, LayoutGrid,
  Link2, ListChecks, Pin, Plus, Quote, Redo2, Tag, Trash2, Type, Undo2, X,
} from 'lucide-react';
import type { Note, ShowToast } from '../types/workspace';
import { AutoField } from './AutoField';
import { editBlock, moveCheck, newBlock, noteBody, parseNote, toggleCheck } from '../utils/noteBlocks';
import type { NoteBlock } from '../utils/noteBlocks';

type Snapshot = Pick<Note, 'body' | 'title'>;
type Panel = 'options' | 'tags' | 'links';
type Focus = { index: number; caret?: number; grip?: boolean };

interface EditorProps {
  note: Note;
  onChange: (note: Note) => void;
  onBack: () => void;
  onCanvas: () => void;
  onDelete: () => void;
  onToast: ShowToast;
  titleRef: React.RefObject<HTMLInputElement | null>;
  pinnedOnCanvas: boolean;
  linkCount: number;
  /** Shown at the start of the bar, for example to bring the notes list back. */
  leading?: React.ReactNode;
  children: React.ReactNode;
}

export function NoteEditor({
  note, onChange, onBack, onCanvas, onDelete, onToast, titleRef,
  pinnedOnCanvas, linkCount, leading, children,
}: EditorProps) {
  const rows = useMemo(() => parseNote(note.body), [note.body]);
  const open = rows.flatMap((row, i) => row.done ? [] : [i]);
  const checked = rows.flatMap((row, i) => row.done ? [i] : []);
  const items = open.filter((i) => rows[i].kind === 'check');
  const total = items.length + checked.length;
  const [expanded, setExpanded] = useState(true);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [tag, setTag] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const history = useRef({ past: [] as Snapshot[], future: [] as Snapshot[], field: '', time: 0 });
  const [drag, setDrag] = useState<{ from: number; to: number; start: number } | null>(null);

  useLayoutEffect(() => {
    const el = modal.current;
    if (!el || !panel) return;
    el.showModal();
    if (panel === 'tags') el.querySelector('input')?.focus();
    return () => el.close();
  }, [panel]);

  const focus = ({ index, caret, grip }: Focus) => {
    const row = page.current?.querySelector<HTMLElement>('[data-row="' + index + '"]');
    const field = row?.querySelector<HTMLTextAreaElement>('textarea');
    if (!field) return;
    if (grip) row?.querySelector<HTMLButtonElement>('.item-grip')?.focus();
    else {
      field.focus({ preventScroll: true });
      const pos = caret ?? field.value.length;
      field.setSelectionRange(pos, pos);
    }
    row?.scrollIntoView({ block: 'nearest' });
  };

  useLayoutEffect(() => {
    if (pendingFocus.current) focus(pendingFocus.current);
    pendingFocus.current = null;
  }, [note.body, expanded]);

  const snapshot = () => ({ title: note.title, body: note.body });
  const change = (patch: Partial<Snapshot>, field = '', target?: Focus) => {
    if (patch.body && patch.body.length > 50000) {
      onToast('This note is full. Start another note to keep writing.');
      return;
    }
    const h = history.current;
    const now = Date.now();
    if (!field || field !== h.field || now - h.time > 750) {
      h.past.push(snapshot());
      if (h.past.length > 60) h.past.shift();
    }
    h.time = now;
    h.field = field;
    h.future = [];
    pendingFocus.current = target ?? null;
    onChange({ ...note, ...patch });
  };

  const restore = (redo = false) => {
    const h = history.current;
    const next = (redo ? h.future : h.past).pop();
    if (!next) return;
    (redo ? h.past : h.future).push(snapshot());
    h.field = '';
    setDrag(null);
    onChange({ ...note, ...next });
  };

  const commit = (next: NoteBlock[], target?: Focus) => change({ body: noteBody(next) }, '', target);

  const insert = (kind: NoteBlock['kind']) => {
    const index = rows.length;
    if (kind === 'text' && rows[rows.length - 1].kind === 'text') {
      focus({ index: rows.length - 1 });
      return;
    }
    if (note.body === '') commit([newBlock(kind)], { index: 0 });
    else commit([...rows, newBlock(kind)], { index });
  };

  const remove = (index: number, withFocus = false) => {
    const next = rows.filter((_, i) => i !== index);
    const visible = next.flatMap((row, i) => row.done ? [] : [i]);
    const previous = visible.filter((i) => i < index).pop() ?? visible[0] ?? 0;
    commit(next, withFocus ? { index: previous } : undefined);
  };

  const edit = (index: number, field: HTMLTextAreaElement) => {
    const value = field.value;
    const row = rows[index];
    const next = editBlock(rows, index, value);
    if (row.kind !== 'text' && next.length > rows.length) {
      const before = value.slice(0, field.selectionStart).split('\n');
      commit(next, { index: index + before.length - 1, caret: before[before.length - 1].length });
    } else if (row.kind === 'text' && /(^|\n)\s*(?:(?:[-*]\s+)?\[[ xX]?\]|>[ \t])/.test(value)) {
      const before = parseNote(value.slice(0, field.selectionStart));
      commit(next, { index: index + before.length - 1, caret: before[before.length - 1].text.length });
    } else {
      change({ body: noteBody(next) }, 'row-' + index);
    }
  };

  const onRowKey = (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const row = rows[index];
    if (e.nativeEvent.isComposing) return;
    const { selectionStart, selectionEnd } = e.currentTarget;
    if (e.key === 'Enter' && row.kind !== 'text') {
      e.preventDefault();
      const next = [...rows];
      const first = row.text.slice(0, selectionStart);
      const rest = row.text.slice(selectionEnd);
      next.splice(index, 1, { ...row, text: first }, newBlock(row.kind === 'check' ? 'check' : 'text', rest));
      commit(next, { index: index + 1, caret: 0 });
    } else if (e.key === 'Backspace' && !row.text && (row.kind !== 'text' || rows.length > 1)) {
      e.preventDefault();
      remove(index, true);
    } else if ((e.key === 'ArrowUp' && selectionEnd === 0) ||
               (e.key === 'ArrowDown' && selectionStart === row.text.length)) {
      const visible = expanded ? [...open, ...checked] : open;
      const dir = e.key === 'ArrowUp' ? -1 : 1;
      const dest = visible[visible.indexOf(index) + dir];
      if (dest !== undefined) {
        e.preventDefault();
        focus({ index: dest, caret: dir > 0 ? 0 : undefined });
      }
    }
  };

  const move = (from: number, to: number, keyboard = false) => {
    const moved = moveCheck(rows, from, to);
    if (moved !== rows) commit(moved, keyboard ? { index: to, grip: true } : undefined);
    setDrag(null);
  };

  const renderRow = (index: number) => {
    const row = rows[index];
    const group = row.done ? checked : items;
    const label = row.kind === 'check' ? 'List item ' + (group.indexOf(index) + 1)
      : row.kind === 'quote' ? 'Quote' : 'Note content';
    const name = row.text.trim() || label;
    const target = drag && drag.from !== index && drag.to === index;
    return (
      <div key={index} data-row={index}
        className={['note-row', 'note-row--' + row.kind, row.done && 'is-done',
          drag?.from === index && 'is-moving', target && (drag.from < index ? 'drop-after' : 'drop-before'),
        ].filter(Boolean).join(' ')}>
        {row.kind === 'check' && (
          <>
            <button type="button" className="item-grip" aria-label={'Move ' + name}
              title="Drag to reorder or use the arrow keys" disabled={group.length < 2}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary) return;
                e.preventDefault();
                e.currentTarget.parentElement!.style.setProperty('--lift', '0px');
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ from: index, to: index, start: e.clientY + page.current!.scrollTop });
              }}
              onPointerMove={(e) => {
                if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const container = page.current!;
                const bounds = container.getBoundingClientRect();
                if (e.clientY < bounds.top + 40) container.scrollTop -= 12;
                if (e.clientY > bounds.bottom - 40) container.scrollTop += 12;
                const moving = e.currentTarget.parentElement!;
                moving.style.setProperty('--lift', (e.clientY + container.scrollTop - drag.start) + 'px');
                // Hit-test the other rows, even if a thumb strays outside the grip.
                const over = document.elementFromPoint(bounds.left + bounds.width / 2, e.clientY)?.closest<HTMLElement>('[data-row]');
                const to = Number(over?.dataset.row);
                const dest = over && container.contains(over) && group.includes(to) ? to : index;
                if (dest !== drag.to) setDrag({ ...drag, to: dest });
              }}
              onPointerUp={() => { if (drag) move(index, drag.to); }}
              onLostPointerCapture={() => setDrag(null)}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const to = group[group.indexOf(index) + (e.key === 'ArrowUp' ? -1 : 1)];
                if (to !== undefined) move(index, to, true);
              }}>
              <GripVertical size={18} />
            </button>
            <label className="item-check">
              <input type="checkbox" checked={row.done}
                aria-label={name}
                onChange={() => commit(rows.map((r, i) => i === index ? toggleCheck(r) : r))} />
            </label>
          </>
        )}
        <AutoField
          aria-label={row.done ? 'Checked ' + label : label}
          className="note-row-field"
          placeholder={row.kind === 'check' ? 'List item' : row.kind === 'quote' ? 'Quote' : 'Take a note…'}
          value={row.text}
          onChange={(e) => edit(index, e.currentTarget)}
          onKeyDown={(e) => onRowKey(index, e)}
          onBlur={(e) => {
            if (row.kind !== 'check' || row.text.trim() || rows.length <= 1) return;
            const nextEl = e.relatedTarget as HTMLElement | null;
            if (nextEl && nextEl.closest('[data-row="' + index + '"]')) return;
            remove(index);
          }}
        />
        {row.kind !== 'text' && (
          <button type="button" className="row-remove" aria-label={'Remove ' + name}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => remove(index)}>
            <X size={17} />
          </button>
        )}
      </div>
    );
  };

  const canvasLabel = pinnedOnCanvas ? 'See on canvas' : 'Put on canvas';
  const panelTitle = panel === 'tags' ? 'Tags' : panel === 'links' ? 'Linked items' : 'Note options';
  return (
    <div className="note-editor"
      onKeyDown={(e) => {
        if (panel || !(e.ctrlKey || e.metaKey)) return;
        const key = e.key.toLowerCase();
        if (key === 'z' || key === 'y') {
          e.preventDefault();
          restore(e.shiftKey || key === 'y');
        }
      }}>
      <header className="note-editor__bar">
        <button type="button" className="notes-back" onClick={onBack} aria-label="Back to notes">
          <ArrowLeft size={22} />
        </button>
        {leading}
        <div className="note-editor__actions">
          <button type="button" aria-label="Undo" title="Undo" disabled={!history.current.past.length} onClick={() => restore()}>
            <Undo2 size={20} />
          </button>
          <button type="button" aria-label="Redo" title="Redo" disabled={!history.current.future.length} onClick={() => restore(true)}>
            <Redo2 size={20} />
          </button>
          <button type="button" aria-label={note.pinned ? 'Stop keeping at top' : 'Keep at top of list'} title={note.pinned ? 'Stop keeping at top' : 'Keep at top of list'}
            aria-pressed={note.pinned} onClick={() => onChange({ ...note, pinned: !note.pinned })}>
            <Pin size={19} fill={note.pinned ? 'currentColor' : 'none'} />
          </button>
          <button type="button" aria-label={canvasLabel} title={canvasLabel} onClick={onCanvas}>
            <LayoutGrid size={19} />
          </button>
          <button type="button" aria-label="Note options" title="Note options" onClick={() => setPanel('options')}>
            <Ellipsis size={21} />
          </button>
        </div>
      </header>

      <div className="note-page" ref={page}>
        <input ref={titleRef} type="text" className="note-title-input" placeholder="Title"
          aria-label="Note title" value={note.title} maxLength={200}
          onChange={(e) => change({ title: e.target.value }, 'title')}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (open.length) focus({ index: open[0] });
            else insert('check');
          }} />
        {note.tags.length > 0 && (
          <div className="tag-strip">
            {note.tags.map((t) => (
              <button key={t} type="button" className="tag-pill" onClick={() => setPanel('tags')}>#{t}</button>
            ))}
          </div>
        )}
        <div className="note-rows">
          {open.map(renderRow)}
          {total > 0 && (
            <button type="button" className="add-list-item" onClick={() => insert('check')}>
              <Plus size={20} /> List item
            </button>
          )}
          {checked.length > 0 && (
            <>
              <button type="button" className="checked-heading" aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}>
                <ChevronDown size={18} />
                {checked.length} checked {checked.length === 1 ? 'item' : 'items'}
              </button>
              {expanded && checked.map(renderRow)}
            </>
          )}
        </div>
      </div>

      <div className="note-tools" role="group" aria-label="Note tools">
        <button type="button" aria-label="Add checklist item" onClick={() => insert('check')}>
          <ListChecks size={21} /> Checklist
        </button>
        <button type="button" onClick={() => insert('text')}><Type size={19} /> Text</button>
        <button type="button" onClick={() => insert('quote')}><Quote size={18} /> Quote</button>
        <button type="button" onClick={() => setPanel('tags')}><Tag size={18} /> Tags</button>
        <button type="button" onClick={() => setPanel('links')}>
          <Link2 size={20} /> {linkCount ? 'Links (' + linkCount + ')' : 'Link'}
        </button>
      </div>

      {panel && (
        <dialog className="note-sheet" ref={modal} aria-label={panelTitle}
          onCancel={() => setPanel(null)}
          onClick={(e) => { if (e.target === e.currentTarget) setPanel(null); }}>
          <div className="note-sheet-content">
            <header>
              <h3>{panelTitle}</h3>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setPanel(null)}><X size={20} /></button>
            </header>
            {panel === 'links' && children}
            {panel === 'options' && (
              <div className="note-commands">
                <button type="button" onClick={onCanvas}><LayoutGrid size={18} />{canvasLabel}</button>
                <button type="button" onClick={() => setPanel('links')}><Link2 size={18} />Linked items</button>
                <button type="button" onClick={() => {
                  const converted = total
                    ? rows.map((r) => r.kind === 'check' ? newBlock('text', r.text) : r)
                    : rows.flatMap((r) => r.kind === 'text' ? r.text.split('\n').map((line) => newBlock('check', line)) : r);
                  commit(converted);
                  setPanel(null);
                }}>
                  <ListChecks size={18} />{total ? 'Remove checkboxes' : 'Turn text into checklist'}
                </button>
                {checked.length > 0 && (
                  <>
                    <button type="button" onClick={() => {
                      commit(rows.map((r) => r.done ? toggleCheck(r) : r));
                      setPanel(null);
                    }}><CheckCheck size={18} />Uncheck all</button>
                    <button type="button" onClick={() => {
                      commit(rows.filter((r) => !r.done));
                      setPanel(null);
                    }}><X size={18} />Remove checked items</button>
                  </>
                )}
                <button type="button" className="btn--danger" onClick={onDelete}>
                  <Trash2 size={18} />Delete note
                </button>
              </div>
            )}
            {panel === 'tags' && (
              <>
                <form className="tag-add-form" onSubmit={(e) => {
                  e.preventDefault();
                  const clean = tag.trim().toLowerCase().replace(/^#/, '').trim();
                  if (!clean || note.tags.length >= 20) return;
                  if (!note.tags.includes(clean)) onChange({ ...note, tags: [...note.tags, clean] });
                  setTag('');
                }}>
                  <input type="text" className="field-input" placeholder="Add a tag" aria-label="Add tag"
                    maxLength={40} value={tag} onChange={(e) => setTag(e.target.value)} />
                  <button className="btn btn--primary" disabled={!tag.trim() || note.tags.length >= 20}>Add</button>
                </form>
                <div className="tag-strip">
                  {note.tags.map((t) => (
                    <button key={t} type="button" className="tag-pill" aria-label={'Remove tag ' + t}
                      onClick={() => onChange({ ...note, tags: note.tags.filter((v) => v !== t) })}>
                      #{t}<X size={14} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}

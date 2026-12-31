import { StudioDialog } from './StudioDialog';
import { StudioSelect } from './StudioSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, FileText, Frame, Image as ImageIcon, Link2, MessageSquareText, Palette, Quote, Search, StickyNote, X } from 'lucide-react';
import type { EntityKind, WorkspaceState } from '../types/workspace';
import { cleanConvexArgs, queryConvexOverHttp } from '../utils/convexHttpFallback';
import { localDesigns } from '../design/localDb';
import { readUrl } from '../utils/safeUrl';
import { searchWorkspace } from '../utils/workspaceText';
import type { Found } from '../utils/workspaceText';
import { useT, type TranslationKey } from '../i18n/translations';
import { FindAiSection } from './FindAiSection';
import { TaskGuessLine } from './TaskText';
import { readTask, readTodoPrefix, type TaskGuess } from '../utils/taskText';

export type SaveKind = 'thought' | 'todo' | 'card' | 'link';

const ICONS: Record<EntityKind, typeof FileText> = {
  thought: MessageSquareText,
  note: FileText,
  todo: CheckSquare,
  commonplace: Quote,
  canvas_item: StickyNote,
  design: Frame,
};

function iconForFound(item: Found): typeof FileText {
  if (item.kind === 'canvas_item') {
    if (item.cardKind === 'swatch' || item.cardKind === 'gradient') return Palette;
    if (item.cardKind === 'link') return Link2;
    if (
      item.cardKind === 'image' ||
      item.cardKind === 'ui_snippet' ||
      item.cardKind === 'before_after' ||
      item.cardKind === 'motion'
    ) {
      return ImageIcon;
    }
  }
  return ICONS[item.kind];
}

const SAVES: { kind: SaveKind; label: TranslationKey; Icon: typeof FileText }[] = [
  { kind: 'thought', label: 'find.kindThought', Icon: MessageSquareText },
  { kind: 'todo', label: 'find.kindTask', Icon: CheckSquare },
  { kind: 'card', label: 'canvas.sticky', Icon: StickyNote },
  { kind: 'link', label: 'board.link', Icon: Link2 },
];

interface DesignSearchEntry {
  id: string;
  spaceId: string;
  name: string;
  updatedAt: number;
}

interface FindDialogProps {
  state: WorkspaceState;
  /** Where it is saved, unless someone picks another. */
  spaceId: string;
  ownerId?: string;
  sessionToken?: string | null;
  onOpen: (item: Found) => void;
  onOpenDesign?: (designId: string, spaceId: string) => void;
  /** `task` holds what was read out of the words when it is saved as one. */
  onSave: (kind: SaveKind, text: string, task: TaskGuess | undefined, spaceId: string) => void;
  onClose: () => void;
}

export function FindDialog({ state, spaceId, ownerId = 'local', sessionToken, onOpen, onOpenDesign, onSave, onClose }: FindDialogProps) {
  const tr = useT();
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [designs, setDesigns] = useState<DesignSearchEntry[]>([]);
  const query = text.trim();
  const [target, setTarget] = useState(spaceId);
  const spaceName = state.spaces.find((s) => s.id === target)?.name ?? '';
  /** "todo: …" is saved as a task, so there is nothing to look for. */
  const taskText = readTodoPrefix(query);
  const [keepWords, setKeepWords] = useState(false);
  const guess = useMemo(() => (taskText && !keepWords ? readTask(taskText) : null), [taskText, keepWords]);

  useEffect(() => {
    let live = true;
    const merge = (incoming: DesignSearchEntry[]) => {
      setDesigns((prev) => {
        const map = new Map<string, DesignSearchEntry>();
        for (const item of [...prev, ...incoming]) {
          const cur = map.get(item.id);
          if (!cur || item.updatedAt > cur.updatedAt) map.set(item.id, item);
        }
        return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
      });
    };
    void localDesigns.byOwner(ownerId).then((rows) => {
      if (live && rows.length) merge(rows.map((d) => ({ id: d.id, spaceId: d.spaceId, name: d.name, updatedAt: d.updatedAt })));
    }).catch(() => {});
    if (sessionToken) {
      void queryConvexOverHttp<DesignSearchEntry[]>('designs:listAll', cleanConvexArgs({ sessionToken }), 8_000)
        .then((res) => { if (live && res.ok && Array.isArray(res.value)) merge(res.value); })
        .catch(() => {});
    }
    return () => { live = false; };
  }, [ownerId, sessionToken]);

  const saveLabels: Record<SaveKind, string> = {
    thought: tr('find.kindThought'),
    todo: tr('find.kindTask'),
    card: tr('find.kindSticky'),
    link: tr('find.kindLink'),
  };

  const results = useMemo(() => (taskText ? [] : searchWorkspace(state, query, query ? 30 : 6)), [state, query, taskText]);
  const designResults = useMemo(() => {
    if (!onOpenDesign || !designs.length || taskText) return [];
    const q = query.toLowerCase();
    const matched = q
      ? designs.filter((d) => {
        const spaceLabel = state.spaces.find((s) => s.id === d.spaceId)?.name.toLowerCase() ?? '';
        return d.name.toLowerCase().includes(q) || spaceLabel.includes(q) || 'design'.includes(q) || 'desain'.includes(q);
      })
      : designs;
    return matched.slice(0, query ? 8 : 3);
  }, [designs, onOpenDesign, query, state.spaces, taskText]);
  const saves = !query ? [] : taskText ? SAVES.filter((s) => s.kind === 'todo') : SAVES.filter((s) => s.kind !== 'link' || readUrl(query));
  const firstSave = results.length + designResults.length;
  const total = firstSave + saves.length;
  const current = Math.min(active, Math.max(0, total - 1));

  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const choose = (index: number) => {
    if (index < results.length) onOpen(results[index]);
    else if (index < results.length + designResults.length) {
      const d = designResults[index - results.length];
      onOpenDesign?.(d.id, d.spaceId);
    } else if (saves[index - results.length - designResults.length]) {
      const { kind } = saves[index - results.length - designResults.length];
      if (kind === 'todo') onSave(kind, query, guess ?? (taskText ? { title: taskText } : readTask(query) ?? undefined), target);
      else onSave(kind, query, undefined, target);
    }
  };

  const optionProps = (index: number) => ({
    id: 'find-' + index,
    type: 'button' as const,
    'data-active': index === current || undefined,
    onClick: () => choose(index),
    onPointerMove: () => setActive(index),
  });

  return (
    <StudioDialog
      className="find-dialog"
      aria-label={tr('nav.findOrAdd')}
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="find-body">
        <div className="find-input">
          <Search size={20} aria-hidden="true" />
          <input
            type="text"
            autoComplete="off"
            autoFocus
            enterKeyHint="go"
            maxLength={2000}
            placeholder={tr('find.placeholder')}
            aria-label={tr('find.placeholder')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setActive(0);
              if (!e.target.value.trim()) setKeepWords(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                // Enter opens what was found. With Shift it is saved, whatever was found.
                choose(e.shiftKey && saves.length ? firstSave : current);
              } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && total) {
                e.preventDefault();
                setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + total) % total);
              }
            }}
          />
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}>
            <X size={19} />
          </button>
        </div>

        {guess && <div className="find-guess"><TaskGuessLine guess={guess} onKeepWords={() => setKeepWords(true)} /></div>}
        <div className="find-results" ref={list} hidden={Boolean(taskText)}>
          <p className="find-heading" role="status">
            {!query ? ((results.length || designResults.length) ? tr('find.recent') : tr('find.empty'))
              : (results.length || designResults.length) ? tr('find.found') : tr('find.nothingFound')}
          </p>
          {results.map((item, i) => {
            const Icon = iconForFound(item);
            return (
              <button key={item.kind + item.id} className="find-item" {...optionProps(i)}>
                <Icon size={18} aria-hidden="true" />
                <span className="find-item__text">
                  <strong className={item.done ? 'is-done' : ''}>{item.title}</strong>
                  {item.detail && <span>{item.detail}</span>}
                </span>
                <span className="find-item__space">
                  {state.spaces.find((s) => s.id === item.spaceId)?.name}
                </span>
              </button>
            );
          })}
          {designResults.map((d, i) => (
            <button key={`design:${d.id}`} className="find-item" {...optionProps(results.length + i)}>
              <Frame size={18} aria-hidden="true" />
              <span className="find-item__text">
                <strong>{d.name}</strong>
                <span>{tr('nav.design')}</span>
              </span>
              <span className="find-item__space">
                {state.spaces.find((s) => s.id === d.spaceId)?.name}
              </span>
            </button>
          ))}
        </div>

        {sessionToken && query.length >= 2 && !taskText && (
          <FindAiSection
            sessionToken={sessionToken}
            query={query}
            onSaveThought={(answerText) => onSave('thought', answerText, undefined, target)}
          />
        )}

        {saves.length > 0 && (
          <div className="find-save" role="group" aria-label={tr('find.saveInAs', { space: spaceName })}>
            <div className="find-save__where">
              <span className="find-heading">{tr('find.saveIn')}</span>
              {state.spaces.length > 1
                ? <StudioSelect className="find-space" aria-label={tr('capture.spaceLabel')} value={target} onChange={setTarget} options={state.spaces.map((s) => ({ value: s.id, label: s.name }))} />
                : <strong>{spaceName}</strong>}
              <span className="find-heading">{tr('find.as')}</span>
            </div>
            <div className="find-save__kinds">
              {saves.map(({ kind, Icon }, i) => (
                <button key={kind} className={`find-chip ${i === 0 ? 'is-first' : ''}`} {...optionProps(firstSave + i)}>
                  <Icon size={17} aria-hidden="true" /> {saveLabels[kind]}{i === 0 && <kbd>{firstSave ? 'Shift + Enter' : 'Enter'}</kbd>}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </StudioDialog>
  );
}

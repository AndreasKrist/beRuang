import { StudioDialog } from './StudioDialog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, FileText, Image as ImageIcon, Link2, MessageSquareText, Palette, Quote, Search, StickyNote, X } from 'lucide-react';
import type { EntityKind, WorkspaceState } from '../types/workspace';
import { readUrl } from '../utils/safeUrl';
import { searchWorkspace } from '../utils/workspaceText';
import type { Found } from '../utils/workspaceText';
import { useT } from '../i18n/translations';
import { FindAiSection } from './FindAiSection';

export type SaveKind = 'thought' | 'todo' | 'card' | 'link';

const ICONS: Record<EntityKind, typeof FileText> = {
  thought: MessageSquareText,
  note: FileText,
  todo: CheckSquare,
  commonplace: Quote,
  canvas_item: StickyNote,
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

const SAVES: { kind: SaveKind; label: string; Icon: typeof FileText }[] = [
  { kind: 'thought', label: 'Thought', Icon: MessageSquareText },
  { kind: 'todo', label: 'Task', Icon: CheckSquare },
  { kind: 'card', label: 'Sticky', Icon: StickyNote },
  { kind: 'link', label: 'Link', Icon: Link2 },
];

interface FindDialogProps {
  state: WorkspaceState;
  spaceName: string;
  sessionToken?: string | null;
  onOpen: (item: Found) => void;
  onSave: (kind: SaveKind, text: string) => void;
  onClose: () => void;
}

export function FindDialog({ state, spaceName, sessionToken, onOpen, onSave, onClose }: FindDialogProps) {
  const tr = useT();
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const query = text.trim();

  const saveLabels: Record<SaveKind, string> = {
    thought: tr('find.kindThought'),
    todo: tr('find.kindTask'),
    card: tr('find.kindSticky'),
    link: tr('find.kindLink'),
  };

  const results = useMemo(() => searchWorkspace(state, query, query ? 30 : 6), [state, query]);
  const saves = !query ? [] : SAVES.filter((s) => s.kind !== 'link' || readUrl(query));
  const total = results.length + saves.length;
  const current = Math.min(active, total - 1);

  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const choose = (index: number) => {
    if (index < results.length) onOpen(results[index]);
    else if (saves[index - results.length]) onSave(saves[index - results.length].kind, query);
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
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                choose(current);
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

        <div className="find-results" ref={list}>
          <p className="find-heading" role="status">
            {!query ? (results.length ? tr('find.recent') : tr('find.empty'))
              : results.length ? tr('find.found') : tr('find.nothingFound')}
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
        </div>

        {sessionToken && query.length >= 2 && (
          <FindAiSection
            sessionToken={sessionToken}
            query={query}
            onSaveThought={(answerText) => onSave('thought', answerText)}
          />
        )}

        {saves.length > 0 && (
          <div className="find-save" role="group" aria-label={tr('find.saveInAs', { space: spaceName })}>
            <span className="find-heading">{tr('find.saveInAs', { space: spaceName })}</span>
            <div>
              {saves.map(({ kind, Icon }, i) => (
                <button key={kind} className="find-chip" {...optionProps(results.length + i)}>
                  <Icon size={17} aria-hidden="true" /> {saveLabels[kind]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </StudioDialog>
  );
}

import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { AccentColor, Space, SpaceMotif } from '../types/workspace';
import { useT, type TranslationKey } from '../i18n/translations';
import { SpaceMotifIcon } from './SpaceMotifIcon';

const ACCENTS: { id: AccentColor; label: TranslationKey }[] = [
  { id: 'cobalt', label: 'color.cobalt' },
  { id: 'vermilion', label: 'color.vermilion' },
  { id: 'marigold', label: 'color.marigold' },
  { id: 'mint', label: 'color.mint' },
  { id: 'orchid', label: 'color.orchid' },
];
const MOTIFS: { id: SpaceMotif; label: TranslationKey }[] = [
  { id: 'arch', label: 'motif.arch' },
  { id: 'circle', label: 'motif.circle' },
  { id: 'blocks', label: 'motif.blocks' },
  { id: 'wave', label: 'motif.wave' },
];

type Look = Pick<Space, 'name' | 'accent' | 'motif'>;

interface SpaceFormProps {
  space?: Space;
  onSave: (look: Look) => void;
  onCancel: () => void;
  /** Asks first. Missing for the only space there is. */
  onDelete?: () => void;
  /** More about an existing space, like its brief for Claude. */
  children?: React.ReactNode;
}

/** Creates a space, or changes an existing one when `space` is given. */
export function SpaceForm({ space, onSave, onCancel, onDelete, children }: SpaceFormProps) {
  const tr = useT();
  const [name, setName] = useState(space?.name ?? '');
  const [accent, setAccent] = useState<AccentColor>(space?.accent ?? 'cobalt');
  const [motif, setMotif] = useState<SpaceMotif>(space?.motif ?? 'arch');
  return (
    <form
      className="new-space-card"
      aria-label={space ? tr('aria.editSpace', { name: space.name }) : tr('nav.newSpace')}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave({ name: name.trim(), accent, motif });
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <input
        type="text"
        className="field-input"
        placeholder={tr('space.namePlaceholder')}
        maxLength={80}
        aria-label={tr('aria.spaceName')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
      />
      <div className="picker-row" role="group" aria-label={tr('aria.color')}>
        {ACCENTS.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`tone-dot tone-dot--${c.id} ${accent === c.id ? 'is-current' : ''}`}
            aria-label={tr(c.label)}
            aria-pressed={accent === c.id}
            onClick={() => setAccent(c.id)}
          />
        ))}
      </div>
      <div className="picker-row" role="group" aria-label={tr('aria.icon')}>
        {MOTIFS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`motif-choice ${motif === m.id ? 'is-current' : ''}`}
            aria-label={tr(m.label)}
            aria-pressed={motif === m.id}
            onClick={() => setMotif(m.id)}
          >
            <SpaceMotifIcon motif={m.id} accent={accent} size={20} />
          </button>
        ))}
      </div>
      <div className="new-space-card__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={!name.trim()}>
          {space ? tr('common.save') : tr('space.make')}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>{tr('common.cancel')}</button>
      </div>
      {children}
      {space && (
        <div className="space-form-end">
          <button type="button" className="btn btn--ghost btn--danger btn--sm" disabled={!onDelete} aria-describedby={onDelete ? undefined : 'only-space'} onClick={onDelete}>
            <Trash2 size={14} />
            <span>{tr('space.delete')}</span>
          </button>
          {!onDelete && <p className="muted-hint" id="only-space">{tr('space.onlyOne')}</p>}
        </div>
      )}
    </form>
  );
}

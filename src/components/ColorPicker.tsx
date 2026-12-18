import React, { useState } from 'react';
import { X } from 'lucide-react';
import { StudioDialog } from './StudioDialog';
import { useT } from '../i18n/translations';

interface Props {
  value: string;
  'aria-label': string;
  onChange: (value: string) => void;
}

export function ColorPicker({ value, 'aria-label': label, onChange }: Props) {
  const tr = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const close = () => setDraft(null);
  const hex = draft?.trim().replace(/^#/, '') ?? '';
  const valid = /^[0-9a-f]{6}$/i.test(hex);
  const color = valid ? '#' + hex : value;
  return (
    <>
      <button type="button" className="color-trigger" aria-label={label + ', ' + value}
        aria-haspopup="dialog" style={{ backgroundColor: value }} onClick={() => setDraft(value)} />
      {draft !== null && (
        <StudioDialog className="note-sheet" aria-label={label} onCancel={close}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            if (event.target === event.currentTarget) close();
          }}>
          <div className="note-sheet-content color-picker">
            <header>
              <h3>{label}</h3>
              <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={close}><X size={20} /></button>
            </header>
            <div className="color-preview" style={{ backgroundColor: color }} />
            {['Red', 'Green', 'Blue'].map((name, i) => {
              const start = 1 + i * 2;
              const channel = parseInt(color.slice(start, start + 2), 16);
              return (
                <label key={name}>
                  {name}
                  <input type="range" min={0} max={255} value={channel} onChange={event => {
                    const digits = Number(event.target.value).toString(16).padStart(2, '0');
                    setDraft(color.slice(0, start) + digits + color.slice(start + 2));
                  }} />
                  <output>{channel}</output>
                </label>
              );
            })}
            <input type="text" className="field-input" aria-label={tr('aria.hexColor')} value={draft}
              autoComplete="off" spellCheck={false} aria-invalid={!valid} onChange={e => setDraft(e.target.value)} />
            {!valid && <p role="status">Enter six hex digits, like #2653F5.</p>}
            <div className="confirm-actions">
              <button type="button" className="btn btn--secondary" onClick={close}>{tr('common.cancel')}</button>
              <button type="button" className="btn btn--primary" disabled={!valid}
                onClick={() => { onChange(color.toLowerCase()); close(); }}>{tr('aria.applyColor')}</button>
            </div>
          </div>
        </StudioDialog>
      )}
    </>
  );
}

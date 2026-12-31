import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import type { Space } from '../types/workspace';
import { StudioDialog } from './StudioDialog';
import { StudioSelect } from './StudioSelect';
import { TaskChips } from './TaskChips';
import { taskWhen, useTaskText, type NewTask } from './TaskText';

/** One line for a new task, from anywhere in the app. */
export function TaskCaptureDialog({ spaces, defaultSpaceId, onAdd, onClose }: {
  spaces: Space[]; defaultSpaceId: string; onAdd: (spaceId: string, task: NewTask) => void; onClose: () => void;
}) {
  const tr = useT();
  const [lang] = useLanguage();
  const line = useTaskText();
  const [spaceId, setSpaceId] = useState(defaultSpaceId);
  return (
    <StudioDialog focusInput className="capture-overlay" aria-label={tr('tasks.new')} onCancel={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="capture-card">
        <header className="capture-card__head">
          <span className="capture-card__eyebrow">{tr('tasks.new')}</span>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}><X size={20} /></button>
        </header>
        <form className="capture-form" onSubmit={(e) => { e.preventDefault(); if (line.text.trim()) onAdd(spaceId, line.task); }}>
          <input type="text" autoComplete="off" className="field-input" maxLength={240} enterKeyHint="done"
            placeholder={tr('tasks.placeholderShort')} aria-label={tr('tasks.placeholder')} value={line.text} onChange={(e) => line.setText(e.target.value)} />
          <TaskChips timing={line.timing} priority={line.priority} guessed={line.guessed} said={taskWhen(line.timing, lang)} onChange={line.setTiming} onPriority={line.setPriority} />
          <div className="capture-footer">
            {spaces.length > 1 && (
              <StudioSelect className="field-select capture-space-select" aria-label={tr('capture.spaceLabel')} value={spaceId} onChange={setSpaceId}
                options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
            )}
            <div className="capture-footer__btns">
              <button type="submit" className="btn btn--primary" disabled={!line.text.trim()}><Plus size={16} /><span>{tr('tasks.add')}</span></button>
            </div>
          </div>
        </form>
      </div>
    </StudioDialog>
  );
}

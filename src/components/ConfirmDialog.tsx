import { StudioDialog } from './StudioDialog';
import React from 'react';
import { useT } from '../i18n/translations';

interface ConfirmDialogProps {
  title: string;
  children: React.ReactNode;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}

/** Asks before something Undo can't cover. Prefer Undo wherever it can. */
export function ConfirmDialog({ title, children, action, onConfirm, onClose }: ConfirmDialogProps) {
  const tr = useT();
  return (
    <StudioDialog
      className="note-sheet"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-text"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="note-sheet-content">
        <h3 id="confirm-title">{title}</h3>
        <p id="confirm-text">{children}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn--secondary" onClick={onClose}>{tr('common.cancel')}</button>
          <button type="button" className="btn btn--primary" onClick={onConfirm}>{action}</button>
        </div>
      </div>
    </StudioDialog>
  );
}

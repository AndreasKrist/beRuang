import React from 'react';
import { useT } from '../i18n/translations';
import type { BackupSummary } from '../types/workspace';
import { StudioDialog } from './StudioDialog';

const SHOWN = 50;

/** What a restore brought back and what it left out. Only opens when something was left out. */
export function RestoreSummaryDialog({ summary, onClose }: { summary: BackupSummary; onClose: () => void }) {
  const tr = useT();
  const skipped = summary.skipped ?? [];
  return (
    <StudioDialog
      className="note-sheet"
      aria-labelledby="restore-title"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="note-sheet-content">
        <h3 id="restore-title">{tr(summary.stopped ? 'restore.stoppedTitle' : 'restore.title')}</h3>
        <p>
          {tr('restore.restored', { spaces: summary.spaces, items: summary.items, designs: summary.designs })}
          <br />
          {tr('restore.skipped', { count: skipped.length })}
        </p>
        {summary.stopped && <p>{tr('restore.stoppedHint')}</p>}
        {skipped.length > 0 && (
          <ul className="restore-skipped">
            {skipped.slice(0, SHOWN).map((item, i) => (
              <li key={i}>
                <strong>{tr(`restore.kind.${item.kind}`)}</strong> {item.label || tr('restore.unnamed')}: {tr(`restore.reason.${item.reason}`)}
              </li>
            ))}
            {skipped.length > SHOWN && <li>{tr('restore.more', { count: skipped.length - SHOWN })}</li>}
          </ul>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn--primary" onClick={onClose}>{tr('restore.ok')}</button>
        </div>
      </div>
    </StudioDialog>
  );
}

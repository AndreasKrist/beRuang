import React, { useEffect, useRef, useState } from 'react';
import { History, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { DesignVersionSummary } from '../files';
import type { DesignDocument } from '../model/types';
import { useSay, shownName } from '../strings';
import { IconButton } from './controls';
import { useModal } from './modal';

interface Props {
  listVersions: () => Promise<DesignVersionSummary[]>;
  onSaveVersion: (name: string) => Promise<DesignVersionSummary>;
  onLoadVersion: (versionId: string) => Promise<DesignDocument | null>;
  onDeleteVersion: (versionId: string) => Promise<void>;
  onRestoreDoc: (doc: DesignDocument) => void;
  onNotice: (message: string) => void;
  onClose: () => void;
}

export function VersionHistoryModal({
  listVersions,
  onSaveVersion,
  onLoadVersion,
  onDeleteVersion,
  onRestoreDoc,
  onNotice,
  onClose,
}: Props) {
  const say = useSay();
  const [versions, setVersions] = useState<DesignVersionSummary[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useModal(box, onClose);

  const load = async () => {
    try {
      setVersions(await listVersions());
    } catch {
      setVersions([]);
    }
  };

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const created = await onSaveVersion(name.trim() || `v${(versions?.length ?? 0) + 1}`);
      setName('');
      setVersions((prev) => [created, ...(prev ?? [])]);
      onNotice(say('versionSaved'));
    } catch {
      onNotice(say('versionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const doc = await onLoadVersion(id);
      if (doc) {
        onRestoreDoc(doc);
        onNotice(say('versionRestored'));
        onClose();
      }
    } catch {
      onNotice(say('versionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onDeleteVersion(id);
      setVersions((prev) => (prev ?? []).filter((v) => v.id !== id));
    } catch {
      onNotice(say('versionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const formatTime = (ms: number) =>
    new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);

  return (
    <div className="de-cmd-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className="de-cmd de-versions" role="dialog" aria-modal="true" aria-label={say('versions')}>
        <header className="de-versions__head">
          <div>
            <History size={15} aria-hidden="true" />
            <strong>{say('versions')}</strong>
          </div>
          <IconButton label={say('close')} onClick={onClose}><X size={16} /></IconButton>
        </header>

        <form className="de-versions__form" onSubmit={(e) => void handleSave(e)}>
          <input
            className="de-hex"
            type="text"
            maxLength={80}
            value={name}
            placeholder={say('versionPlaceholder')}
            aria-label={say('saveVersion')}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
            <Plus size={14} />
            <span>{say('saveVersion')}</span>
          </button>
        </form>

        <div className="de-versions__body">
          {versions === null ? (
            <p className="de-hint">{say('waitVersions')}</p>
          ) : versions.length === 0 ? (
            <p className="de-hint">{say('versionEmpty')}</p>
          ) : (
            <ul className="de-versions__list">
              {versions.map((v) => (
                <li key={v.id} className="de-version-row">
                  <div className="de-version-row__meta">
                    <strong>{shownName(v.name)}</strong>
                    <small>{formatTime(v.createdAt)}{v.createdByName ? ` · ${v.createdByName}` : ''}</small>
                  </div>
                  <div className="de-version-row__actions">
                    <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void handleRestore(v.id)}>
                      <RotateCcw size={12} />
                      <span>{say('restore')}</span>
                    </button>
                    <IconButton label={say('delete')} disabled={busy} onClick={() => void handleDelete(v.id)}>
                      <Trash2 size={13} />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

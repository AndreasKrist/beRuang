import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Link2, Trash2, X } from 'lucide-react';
import { designShareOrigin } from '../../utils/routes';
import type { DesignShareLink, ShareAccess } from '../files';
import { useSay } from '../strings';
import { IconButton, SelectField } from './controls';

interface Props {
  getLink: () => Promise<DesignShareLink | null>;
  saveLink: (mode: 'design' | 'prototype', access: ShareAccess) => Promise<DesignShareLink>;
  revokeLink: () => Promise<void>;
  onNotice: (message: string) => void;
  onClose: () => void;
}

export function ShareDesignModal({ getLink, saveLink, revokeLink, onNotice, onClose }: Props) {
  const say = useSay();
  const [link, setLink] = useState<DesignShareLink | null | undefined>(undefined);
  const [mode, setMode] = useState<'design' | 'prototype'>('design');
  const [access, setAccess] = useState<ShareAccess>('view');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    void getLink()
      .then((found) => {
        if (!live) return;
        setMode(found ? found.mode : 'design');
        setAccess(found?.access ?? 'view');
        setLink(found);
      })
      .catch(() => {
        if (live) {
          setMode('design');
          setLink(null);
        }
      });
    return () => { live = false; };
  }, [getLink]);

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);

  const shareUrl = link ? `${designShareOrigin()}/design-share/${link.token}` : '';

  const handleSave = async (nextMode: 'design' | 'prototype', nextAccess: ShareAccess = access) => {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await saveLink(nextMode, nextAccess);
      setLink(saved);
      setMode(saved.mode);
      setAccess(saved.access);
    } catch {
      // Nothing changed on the server, so never show a choice that isn't in force.
      if (link) { setMode(link.mode); setAccess(link.access); }
      onNotice(say('shareFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onNotice(say('shareCopied'));
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotice(say('shareFailed'));
    }
  };

  const handleRevoke = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await revokeLink();
      setLink(null);
      onNotice(say('shareRevoked'));
    } catch {
      onNotice(say('shareFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="de-cmd-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={box}
        tabIndex={-1}
        className="de-cmd de-share-modal"
        role="dialog"
        aria-modal="true"
        aria-label={say('shareLinkTitle')}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      >
        <div className="de-versions__head">
          <div>
            <Globe size={15} aria-hidden="true" />
            <strong>{say('shareLinkTitle')}</strong>
          </div>
          <IconButton label={say('close')} onClick={onClose}><X size={15} /></IconButton>
        </div>

        <div className="de-share-modal__body">
          <p className="de-hint">{say('shareLinkHint')}</p>

          {link === undefined ? (
            <p className="de-hint" role="status">{say('shareChecking')}</p>
          ) : (
            <>
              <div className="de-share-modal__mode">
                <span id="de-share-default-view-label">{say('shareDefaultView')}</span>
                <div className="de-share-modal__seg" role="radiogroup" aria-labelledby="de-share-default-view-label">
                  {(['design', 'prototype'] as const).map((opt) => {
                    const checked = mode === opt;
                    const selectMode = (next: 'design' | 'prototype') => {
                      setMode(next);
                      if (link && link.mode !== next) void handleSave(next);
                    };
                    return (
                      <button
                        key={opt}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        tabIndex={checked ? 0 : -1}
                        className={checked ? 'is-on' : undefined}
                        disabled={busy}
                        onClick={() => selectMode(opt)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            const other = opt === 'design' ? 'prototype' : 'design';
                            selectMode(other);
                            const sibling = e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[role="radio"]:not([aria-checked="true"])`);
                            sibling?.focus();
                          }
                        }}
                      >
                        {say(opt === 'design' ? 'shareViewDesign' : 'shareViewProto')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="de-share-modal__mode">
                <span aria-hidden="true">{say('shareAccess')}</span>
                <SelectField<ShareAccess> label={say('shareAccess')} disabled={busy} value={access} options={[{ value: 'view', label: say('shareCanView') }, { value: 'comment', label: say('shareCanComment') }, { value: 'edit', label: say('shareCanEdit') }]}
                  onChange={(next) => { setAccess(next); if (link && link.access !== next) void handleSave(mode, next); }} />
              </div>
              {access !== 'view' && <p className="de-hint">{say(access === 'edit' ? 'shareEditHint' : 'shareCommentHint')}</p>}

              {!link ? (
                <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void handleSave(mode)}>
                  <Link2 size={14} />
                  <span>{say('shareCreate')}</span>
                </button>
              ) : (
                <>
                  <div className="de-share-modal__url">
                    <input
                      type="text"
                      readOnly
                      className="de-hex"
                      value={shareUrl}
                      aria-label={say('shareLinkTitle')}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button type="button" className="btn btn--primary btn--sm" onClick={() => void handleCopy()}>
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{say('shareCopy')}</span>
                    </button>
                  </div>
                  <div className="de-share-modal__foot">
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn--secondary btn--sm"
                    >
                      <ExternalLink size={13} />
                      <span>{say('shareOpenLink')}</span>
                    </a>
                    <button type="button" className="btn btn--ghost btn--sm de-danger-btn" disabled={busy} onClick={() => void handleRevoke()}>
                      <Trash2 size={13} />
                      <span>{say('shareRevoke')}</span>
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

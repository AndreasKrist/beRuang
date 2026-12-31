import React, { useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { useT } from '../i18n/translations';
import { Popover } from './Popover';

/** Live sync has trouble, but everything is saved: a small sign that says more when it is asked. */
export function SyncNote({ text, dot, busy, onRetry }: { text: string; /** Only a dot, for the header of a phone. */ dot?: boolean; busy: boolean; onRetry?: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className={dot ? 'sync-dot' : 'icon-btn sync-info'} aria-label={tr('sync.title')} title={tr('sync.title')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {!dot && <Info size={16} aria-hidden="true" />}
      </button>
      {open && (
        <Popover anchor={button} label={tr('sync.title')} titled className="popover--sync" onClose={() => setOpen(false)}>
          <p>{text}</p>
          {onRetry && <div className="popover__foot"><button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={onRetry}>{tr(busy ? 'load.reconnectingBtn' : 'load.retryNow')}</button></div>}
        </Popover>
      )}
    </>
  );
}

import React, { useEffect, useState } from 'react';
import { Frame } from 'lucide-react';
import { pictureKey, readDesignLink, type DesignLink } from '../design/link';
import { localImages } from '../design/localDb';
import { useT } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { CanvasItem } from '../types/workspace';
import { queryConvexOverHttp } from '../utils/convexHttpFallback';

/** A layer of a design, shown as it looked when the design was last saved. */
export function DesignCard({ item, onOpen }: { item: CanvasItem; onOpen?: (link: DesignLink) => void }) {
  const tr = useT();
  const { auth, syncMode, state } = useWorkspace();
  const [picture, setPicture] = useState<string | null | undefined>(undefined);
  const { metaJson, id, spaceId, updatedAt } = item;
  const token = syncMode === 'convex' ? auth.sessionToken : null;
  const shared = !!state.spaces.find((s) => s.id === spaceId)?.isShared;

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    const link = readDesignLink(metaJson);
    const show = (next: string | null) => { if (live) setPicture(next); };
    if (!link) { show(null); return; }
    if (token) {
      // `updatedAt` moves when the design is saved, which brings the new picture in.
      void queryConvexOverHttp<string | null>('designs:cardPicture', { sessionToken: token, cardId: id, spaceId }).then((r) => {
        // A failed request keeps whatever is showing.
        if (r.ok) show(r.value?.startsWith('data:image/') ? r.value : null);
        else if (live) setPicture((was) => was ?? null);
      });
    } else {
      localImages.get(pictureKey(link)).then((blob) => {
        if (!live) return;
        url = blob ? URL.createObjectURL(blob) : null;
        show(url);
      }, () => show(null));
    }
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [metaJson, id, spaceId, updatedAt, token]);

  const link = readDesignLink(metaJson);
  const canOpen = !!link && !!onOpen && !shared;
  return (
    <div className="design-live">
      {picture ? <img src={picture} alt={item.title} draggable={false} onDoubleClick={canOpen ? () => onOpen(link) : undefined} />
        : <p>{picture === null ? tr('canvas.designMissing') : ''}</p>}
      {canOpen && (
        <button type="button" className="btn btn--secondary btn--sm" onPointerDown={(e) => e.stopPropagation()} onClick={() => onOpen(link)}>
          <Frame size={14} /><span>{tr('canvas.openDesign')}</span>
        </button>
      )}
    </div>
  );
}

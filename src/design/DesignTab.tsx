import React, { useMemo } from 'react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { Space } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { connectCloud } from './cloud';
import DesignView from './DesignView';
import { DesignFiles } from './files';
import { readDesignLink } from './link';
import { useSay } from './strings';

interface Props {
  space: Space;
  open: { id: string; node: string | null } | null;
  onOpen: (open: { id: string; node: string | null } | null) => void;
}

/** Fits a layer's shape into a card the canvas allows. */
function cardSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, 420 / Math.max(width, height));
  const clamp = (n: number) => Math.round(Math.min(1400, Math.max(160, n)));
  // Room for the title bar above the picture.
  return { width: clamp(width * scale), height: clamp(height * scale + 44) };
}

/** Connects the design files to the signed-in account and the current space. */
export default function DesignTab({ space, open, onOpen }: Props) {
  const say = useSay();
  const { auth, syncMode, state, addCanvasItem, uploadMoodboardImage } = useWorkspace();
  const owner = auth.user?.id ?? 'local';
  const token = syncMode === 'convex' ? auth.sessionToken : null;
  const files = useMemo(() => new DesignFiles(owner, token ? connectCloud(token) : null), [owner, token]);

  if (space.isShared) return <div className="designs__empty"><p>{say('sharedReadOnly')}</p></div>;

  const liveNodes = (designId: string) => [...new Set(state.canvasItems.flatMap((c) => {
    const link = c.kind === 'design' ? readDesignLink(c.metaJson) : null;
    return link?.designId === designId ? [link.nodeId] : [];
  }))];

  return (
    <DesignView
      files={files} spaceId={space.id} openId={open?.id ?? null} focusNode={open?.node ?? null}
      onOpen={(id) => onOpen(id ? { id, node: null } : null)} liveNodes={liveNodes}
      toCanvas={async (designId, kind, nodeId, name, picture, width, height) => {
        const size = cardSize(width, height);
        const place = { ...freeSpot(state.canvasItems.filter((c) => c.spaceId === space.id), size.width, size.height), ...size };
        if (kind === 'live') {
          await files.savePictures(designId, [{ nodeId, picture }]);
          addCanvasItem({
            spaceId: space.id, kind: 'design', ...place, tone: 'paper', title: name.slice(0, 200), content: '', metaJson: JSON.stringify({ designId, nodeId }),
          });
          return;
        }
        const up = await uploadMoodboardImage(new File([picture], `${name.slice(0, 80) || 'design'}.png`, { type: picture.type }));
        addCanvasItem({
          spaceId: space.id, kind: 'image', ...place, tone: 'paper', title: name.slice(0, 200), content: '',
          imageUrl: up.imageUrl || undefined, storageId: up.storageId, originalSizeBytes: up.originalSizeBytes, fileName: up.fileName,
        });
      }}
    />
  );
}

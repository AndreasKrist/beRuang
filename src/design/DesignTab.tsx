import React, { useMemo } from 'react';
import { useLanguage } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, Space } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { formatPlanDisplayName } from '../utils/planLimits';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { connectCloud } from './cloud';
import DesignView from './DesignView';
import { DesignFiles } from './files';
import { readDesignLink } from './link';
import { encodeDesignLinkLabel, linksForDesign } from './model/workspaceLinks';
import type { SpaceReferences } from './ui/AssetsAndRefsPanel';
import type { WorkspaceLinksApi } from './ui/LayerLinksOverlay';

interface Props {
  space: Space;
  open: { id: string; node: string | null } | null;
  onOpen: (open: { id: string; node: string | null } | null) => void;
  onOpenItem?: (kind: EntityKind, id: string, spaceId?: string) => void;
}

/** Fits a layer's shape into a card the canvas allows. */
function cardSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, 420 / Math.max(width, height));
  const clamp = (n: number) => Math.round(Math.min(1400, Math.max(160, n)));
  // Room for the title bar above the picture.
  return { width: clamp(width * scale), height: clamp(height * scale + 44) };
}

/** Connects the design files to the signed-in account and the current space (including shared spaces). */
export default function DesignTab({ space, open, onOpen, onOpenItem }: Props) {
  const { auth, syncMode, state, addCanvasItem, addConnection, deleteConnection, addTodo, uploadMoodboardImage, notifyDesignsChanged } = useWorkspace();
  const [lang] = useLanguage();
  const owner = auth.user?.id ?? 'local';
  const token = syncMode === 'convex' ? auth.sessionToken : null;
  const files = useMemo(() => new DesignFiles(owner, token ? connectCloud(token) : null), [owner, token]);
  const quota = useMemo(() => {
    if (syncMode !== 'convex' || !auth.user?.plan) return null;
    const limit = auth.user.plan.limits.maxDesigns;
    return {
      used: auth.user.usage?.designsCount ?? 0,
      limit: limit === undefined ? 25 : limit,
      planName: formatPlanDisplayName(auth.user.plan, lang),
      isSharedSpace: Boolean(space.isShared),
    };
  }, [syncMode, auth.user, lang, space.isShared]);

  const liveNodes = (designId: string) => [...new Set(state.canvasItems.flatMap((c) => {
    const link = c.kind === 'design' ? readDesignLink(c.metaJson) : null;
    return link?.designId === designId ? [link.nodeId] : [];
  }))];

  const references = useMemo<SpaceReferences>(() => {
    const images = state.canvasItems
      .filter((c) => c.spaceId === space.id && ((c.kind === 'image' && c.imageUrl) || (c.swatches && c.swatches.length > 0)))
      .slice(0, 36)
      .map((c) => ({ id: c.id, title: c.title, imageUrl: c.imageUrl, swatches: c.swatches }));
    const notes = (state.thoughts ?? [])
      .filter((t) => t.spaceId === space.id && (t.title || t.body))
      .slice(0, 30)
      .map((t) => ({ id: t.id, title: t.title ?? '', body: t.body }));
    return { images, notes };
  }, [state.canvasItems, state.thoughts, space.id]);

  const buildWorkspaceLinks = useMemo(() => {
    const notes = (state.thoughts ?? [])
      .filter((t) => t.spaceId === space.id)
      .map((t) => ({ id: t.id, title: thoughtHeadline(t) }));
    const todos = state.todos
      .filter((t) => t.spaceId === space.id)
      .map((t) => ({ id: t.id, title: t.title, done: t.done }));
    return (designId: string, designName: string): WorkspaceLinksApi => ({
      notes,
      todos,
      links: linksForDesign(state.connections, designId, space.id),
      onLink: (nodeId, nodeName, targetKind, targetId) => {
        addConnection(space.id, designId, 'design', targetId, targetKind, encodeDesignLinkLabel(designName, nodeId, nodeName));
      },
      onCreateTodoAndLink: (nodeId, nodeName, title) => {
        const clean = title.trim();
        if (!clean) return;
        const created = addTodo(space.id, clean, 'medium');
        addConnection(space.id, designId, 'design', created.id, 'todo', encodeDesignLinkLabel(designName, nodeId, nodeName));
      },
      onUnlink: (connectionId) => {
        deleteConnection(connectionId);
      },
      onOpenTarget: (kind, targetId) => {
        onOpen(null);
        onOpenItem?.(kind, targetId, space.id);
      },
    });
  }, [state.thoughts, state.todos, state.connections, space.id, addConnection, deleteConnection, addTodo, onOpen, onOpenItem]);

  return (
    <DesignView
      files={files} spaceId={space.id} spaceName={space.name} references={references} quota={quota} openId={open?.id ?? null} focusNode={open?.node ?? null}
      onOpen={(id) => onOpen(id ? { id, node: null } : null)} liveNodes={liveNodes}
      buildWorkspaceLinks={buildWorkspaceLinks}
      onDeleted={(designId) => state.connections.forEach((c) => { if (c.fromId === designId || c.toId === designId) deleteConnection(c.id); })}
      onDesignsChanged={quota && !quota.isSharedSpace ? notifyDesignsChanged : undefined}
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

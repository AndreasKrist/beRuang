import React, { useMemo, useState } from 'react';
import { CheckSquare, ExternalLink, FileText, Link2, Trash2, X } from 'lucide-react';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import { pageOf, worldBounds } from '../model/document';
import type { DesignLayerLink } from '../model/workspaceLinks';
import { useSay, shownName } from '../strings';

export interface WorkspaceLinksApi {
  notes: { id: string; title: string }[];
  todos: { id: string; title: string; done: boolean }[];
  links: DesignLayerLink[];
  onLink: (nodeId: string, nodeName: string, targetKind: 'thought' | 'todo', targetId: string) => void;
  onCreateTodoAndLink: (nodeId: string, nodeName: string, title: string) => void;
  onUnlink: (connectionId: string) => void;
  onOpenTarget: (kind: 'thought' | 'todo', targetId: string) => void;
}

interface Props {
  editor: Editor;
  workspaceLinks: WorkspaceLinksApi;
}

/**
 * Renders small clickable link markers pinned to the top-right corner of every layer/frame
 * that has linked notes or todos (4.04), with a quick popover to jump to or unlink them.
 */
export function LayerLinksOverlay({ editor, workspaceLinks }: Props) {
  const say = useSay();
  const docNodes = useStore(editor.store, (s) => s.doc.nodes);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const camera = useStore(editor.store, (s) => s.camera);
  const viewport = useStore(editor.store, (s) => s.viewport);
  const [openNodeId, setOpenNodeId] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, DesignLayerLink[]>();
    for (const link of workspaceLinks.links) {
      if (!link.nodeId) continue;
      const n = docNodes[link.nodeId];
      if (!n || !n.visible || pageOf(docNodes, n.id) !== pageId) continue;
      const list = map.get(link.nodeId) ?? [];
      list.push(link);
      map.set(link.nodeId, list);
    }
    return [...map.entries()];
  }, [workspaceLinks.links, docNodes, pageId]);

  if (!grouped.length) return null;

  const toScreen = (x: number, y: number) => ({
    x: (x - camera.x) * camera.zoom,
    y: (y - camera.y) * camera.zoom,
  });

  const titleFor = (link: DesignLayerLink): string => {
    if (link.targetKind === 'todo') {
      return workspaceLinks.todos.find((t) => t.id === link.targetId)?.title ?? say('linkedTask');
    }
    return workspaceLinks.notes.find((n) => n.id === link.targetId)?.title ?? say('linkedNote');
  };

  const activeEntry = openNodeId ? grouped.find(([id]) => id === openNodeId) ?? null : null;

  return (
    <div className="de-comments-layer" aria-label={say('linkedItems')} style={{ pointerEvents: 'none' }}>
      {grouped.map(([nodeId, links]) => {
        const b = worldBounds(docNodes, nodeId);
        const pos = toScreen(b.x + b.width, b.y);
        if (pos.x < -24 || pos.y < -24 || pos.x > viewport.width + 24 || pos.y > viewport.height + 24) return null;
        const hasTodo = links.some((l) => l.targetKind === 'todo');
        const hasNote = links.some((l) => l.targetKind === 'thought');
        const isOpen = openNodeId === nodeId;
        return (
          <button
            key={nodeId}
            type="button"
            className={`de-pin${isOpen ? ' is-active' : ''}`}
            style={{
              left: pos.x,
              top: pos.y,
              pointerEvents: 'auto',
              background: hasTodo && !hasNote ? '#148458' : '#2653F5',
              color: '#FFFFFF',
              transform: 'translate(-50%, -50%)',
              width: 'auto',
              minWidth: 22,
              height: 22,
              padding: '0 6px',
              gap: 3,
              fontSize: 11,
            }}
            title={`${shownName(docNodes[nodeId]?.name ?? '')}: ${links.length} ${say('linkedItems').toLowerCase()}`}
            onClick={(e) => {
              e.stopPropagation();
              editor.select([nodeId]);
              setOpenNodeId(isOpen ? null : nodeId);
            }}
          >
            {hasTodo && !hasNote ? <CheckSquare size={11} /> : hasNote && !hasTodo ? <FileText size={11} /> : <Link2 size={11} />}
            <span>{links.length}</span>
          </button>
        );
      })}

      {activeEntry && (() => {
        const [nodeId, links] = activeEntry;
        const b = worldBounds(docNodes, nodeId);
        const pos = toScreen(b.x + b.width, b.y);
        const left = Math.max(12, Math.min(Math.max(12, viewport.width - 270), pos.x + 14));
        const top = Math.max(12, Math.min(Math.max(12, viewport.height - 220), pos.y - 12));
        return (
          <div
            className="de-comment-pop"
            style={{ left, top, pointerEvents: 'auto', width: 256, padding: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 12 }}>{shownName(docNodes[nodeId]?.name ?? '') || say('linkedItems')}</strong>
              <button type="button" className="de-icon-btn" aria-label={say('close')} onClick={() => setOpenNodeId(null)}>
                <X size={13} />
              </button>
            </div>
            <div style={{ display: 'grid', gap: 4 }}>
              {links.map((link) => (
                <div key={link.connectionId} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    style={{ flex: 1, justifyContent: 'flex-start', gap: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    onClick={() => workspaceLinks.onOpenTarget(link.targetKind, link.targetId)}
                  >
                    {link.targetKind === 'todo' ? <CheckSquare size={12} /> : <FileText size={12} />}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{titleFor(link)}</span>
                    <ExternalLink size={11} style={{ marginLeft: 'auto', flexShrink: 0 }} />
                  </button>
                  <button
                    type="button"
                    className="de-icon-btn"
                    title={say('unlinkItem')}
                    aria-label={say('unlinkItem')}
                    onClick={() => workspaceLinks.onUnlink(link.connectionId)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

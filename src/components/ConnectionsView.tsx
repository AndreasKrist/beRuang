import React, { useMemo, useState } from 'react';
import { BookOpen, CheckSquare, FileText, LayoutGrid, Link2, Trash2 } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, ShowToast } from '../types/workspace';
import { cardLabel, quoteLabel } from '../utils/workspaceText';

interface ConnectionsViewProps {
  compact: boolean;
  spaceId: string;
  onOpenItem: (kind: EntityKind, id: string) => void;
  onToast: ShowToast;
}

interface GraphNode {
  id: string;
  type: EntityKind;
  title: string;
  x: number;
  y: number;
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  compact,
  spaceId,
  onOpenItem,
  onToast,
}) => {
  const { state, addConnection, deleteConnection } = useWorkspace();
  const [fromKey, setFromKey] = useState('');
  const [toKey, setToKey] = useState('');
  const [label, setLabel] = useState('');
  const [showDoneTasks, setShowDoneTasks] = useState(false);

  const doneTaskCount = useMemo(
    () => state.todos.filter((t) => t.spaceId === spaceId && t.done).length,
    [state.todos, spaceId]
  );

  const nodes = useMemo<GraphNode[]>(() => {
    const notes = state.notes.filter((n) => n.spaceId === spaceId);
    const cards = state.canvasItems.filter((c) => c.spaceId === spaceId);
    const todos = state.todos.filter((t) => t.spaceId === spaceId && (showDoneTasks || !t.done));
    const cp = state.commonplace.filter((c) => c.spaceId === spaceId);

    const list: Omit<GraphNode, 'x' | 'y'>[] = [
      ...notes.map((n) => ({ id: n.id, type: 'note' as const, title: n.title || 'Untitled note' })),
      ...cards.map((c) => ({ id: c.id, type: 'canvas_item' as const, title: cardLabel(c) })),
      ...todos.map((t) => ({ id: t.id, type: 'todo' as const, title: t.title })),
      ...cp.map((c) => ({ id: c.id, type: 'commonplace' as const, title: quoteLabel(c) })),
    ];

    // Preserve readable targets on narrow screens and avoid crowding a single ring.
    if (compact || list.length > 10) {
      return list.map((item, i) => ({
        ...item,
        x: i % 2 === 0 ? 165 : 695,
        y: 32 + Math.floor(i / 2) * 64,
      }));
    }

    const centerX = 430;
    const centerY = 235;
    const rx = 315;
    const ry = 170;

    return list.map((item, idx) => {
      const angle = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
      return {
        ...item,
        x: Math.round(centerX + Math.cos(angle) * rx),
        y: Math.round(centerY + Math.sin(angle) * ry),
      };
    });
  }, [state.notes, state.canvasItems, state.todos, state.commonplace, spaceId, compact, showDoneTasks]);

  const columns = compact || nodes.length > 10;
  const graphHeight = columns ? Math.ceil(nodes.length / 2) * 64 : 470;

  const edges = useMemo(() => {
    const nodeIds = new Set(nodes.map((n) => n.id));
    const list: { id: string; fromId: string; toId: string; label?: string; removable: boolean }[] = [];

    for (const c of state.connections) {
      if (nodeIds.has(c.fromId) && nodeIds.has(c.toId)) {
        list.push({ id: c.id, fromId: c.fromId, toId: c.toId, label: c.label, removable: true });
      }
    }
    for (const ci of state.canvasItems) {
      if (ci.spaceId === spaceId && ci.refNoteId && nodeIds.has(ci.id) && nodeIds.has(ci.refNoteId)) {
        list.push({
          id: `implicit-ref-${ci.id}`,
          fromId: ci.id,
          toId: ci.refNoteId,
          label: 'pinned note',
          removable: false,
        });
      }
    }
    for (const t of state.todos) {
      if (t.spaceId === spaceId && t.linkedNoteId && nodeIds.has(t.id) && nodeIds.has(t.linkedNoteId)) {
        list.push({
          id: `implicit-todo-${t.id}`,
          fromId: t.id,
          toId: t.linkedNoteId,
          label: 'task link',
          removable: false,
        });
      }
    }
    for (const cp of state.commonplace) {
      if (cp.spaceId === spaceId && cp.linkedNoteId && nodeIds.has(cp.id) && nodeIds.has(cp.linkedNoteId)) {
        list.push({
          id: `implicit-cp-${cp.id}`,
          fromId: cp.id,
          toId: cp.linkedNoteId,
          label: 'source quote',
          removable: false,
        });
      }
    }
    return list;
  }, [nodes, state.connections, state.canvasItems, state.todos, state.commonplace, spaceId]);

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromKey || !toKey || fromKey === toKey) return;
    const fromNode = nodes.find((n) => n.id === fromKey);
    const toNode = nodes.find((n) => n.id === toKey);
    if (!fromNode || !toNode) return;
    if (edges.some((edge) =>
      (edge.fromId === fromKey && edge.toId === toKey) ||
      (edge.fromId === toKey && edge.toId === fromKey)
    )) {
      onToast('These are already linked');
      return;
    }
    addConnection(spaceId, fromNode.id, fromNode.type, toNode.id, toNode.type, label.trim() || 'linked');
    setFromKey('');
    setToKey('');
    setLabel('');
    onToast('Linked');
  };

  const handleNodeClick = (node: GraphNode) => onOpenItem(node.type, node.id);

  const options = ([
    ['note', 'Notes'], ['todo', 'Tasks'], ['canvas_item', 'Canvas cards'], ['commonplace', 'Quotes'],
  ] as [EntityKind, string][]).map(([type, label]) => {
    const items = nodes.filter((n) => n.type === type);
    return items.length > 0 && (
      <optgroup key={type} label={label}>
        {items.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
      </optgroup>
    );
  });

  return (
    <section className="connections-layout" aria-label="Connections map">
      <div className="connections-container">
        <header className="connections-header">
          <div>
            <h2>Map</h2>
            <p className="muted-hint">
              See how things in this space belong together. Tap anything to open it.
              {doneTaskCount > 0 && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setShowDoneTasks((v) => !v)}
                  >
                    {showDoneTasks ? 'Hide done tasks' : `Show done tasks (${doneTaskCount})`}
                  </button>
                </>
              )}
            </p>
          </div>
          <form className="connection-creator" onSubmit={handleConnect}>
            <select
              className="field-select"
              aria-label="First item"
              value={fromKey}
              onChange={(e) => setFromKey(e.target.value)}
            >
              <option value="">Link this…</option>
              {options}
            </select>
            <select
              className="field-select"
              aria-label="Second item"
              value={toKey}
              onChange={(e) => setToKey(e.target.value)}
            >
              <option value="">…to this</option>
              {options}
            </select>
            <input
              type="text"
              className="field-input"
              placeholder="Why? (optional)"
              aria-label="Connection label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!fromKey || !toKey || fromKey === toKey}
            >
              <Link2 size={15} />
              <span>Link</span>
            </button>
          </form>
        </header>

        <div className="graph-stage">
          {nodes.length === 0 ? (
            <div className="empty-panel empty-panel--center">
              <h3>Nothing to show yet</h3>
              <p>Add a note, a task or a card and it will appear here.</p>
            </div>
          ) : (
            <div
              className={`graph-diagram ${columns ? 'is-columnar' : ''}`}
              style={{ height: graphHeight }}
              role="group"
              aria-label="Connected items diagram"
            >
              <svg viewBox={`0 0 860 ${graphHeight}`} preserveAspectRatio="none" aria-hidden="true">
                {edges.map((edge) => {
                  const a = nodes.find((n) => n.id === edge.fromId);
                  const b = nodes.find((n) => n.id === edge.toId);
                  if (!a || !b) return null;
                  // Route links through the gap between columns, clear of the buttons.
                  const start = columns ? (a.x < 430 ? 320 : 540) : a.x;
                  const end = columns ? (b.x < 430 ? 320 : 540) : b.x;
                  const path = columns
                    ? `M${start} ${a.y} C430 ${a.y} 430 ${b.y} ${end} ${b.y}`
                    : `M${start} ${a.y} L${end} ${b.y}`;
                  return (
                    <path
                      key={edge.id}
                      d={path}
                      vectorEffect="non-scaling-stroke"
                      className={edge.removable ? 'graph-edge' : 'graph-edge graph-edge--implicit'}
                    />
                  );
                })}
              </svg>
              {nodes.map((node) => (
                <button
                  type="button"
                  key={node.id}
                  title={node.title}
                  style={{ left: `${node.x / 860 * 100}%`, top: node.y }}
                  className={`graph-node graph-node--${node.type}`}
                  onClick={() => handleNodeClick(node)}
                >
                  <span>{node.title || 'Untitled'}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="connections-table-wrap">
          <h3>Links ({edges.length})</h3>
          {edges.length === 0 ? (
            <p className="muted-hint">No links yet. Choose two things above and press Link.</p>
          ) : (
            <ul className="connections-list">
              {edges.map((edge) => {
                const a = nodes.find((n) => n.id === edge.fromId);
                const b = nodes.find((n) => n.id === edge.toId);
                if (!a || !b) return null;
                const IconA =
                  a.type === 'note'
                    ? FileText
                    : a.type === 'todo'
                    ? CheckSquare
                    : a.type === 'commonplace'
                    ? BookOpen
                    : LayoutGrid;
                const IconB =
                  b.type === 'note'
                    ? FileText
                    : b.type === 'todo'
                    ? CheckSquare
                    : b.type === 'commonplace'
                    ? BookOpen
                    : LayoutGrid;

                return (
                  <li key={edge.id} className="connection-row">
                    <button type="button" className="connection-entity" onClick={() => handleNodeClick(a)}>
                      <IconA size={14} />
                      <span>{a.title}</span>
                    </button>
                    <span className="connection-badge">{edge.label || 'linked'}</span>
                    <button type="button" className="connection-entity" onClick={() => handleNodeClick(b)}>
                      <IconB size={14} />
                      <span>{b.title}</span>
                    </button>
                    {edge.removable && (
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        aria-label="Remove link"
                        onClick={() => onToast('Link removed', deleteConnection(edge.id))}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};

import { StudioSelect } from './StudioSelect';
import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckSquare, FileText, LayoutGrid, Link2, PenTool, Trash2 } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { connectCloud } from '../design/cloud';
import { DesignFiles, type DesignSummary } from '../design/files';
import { parseDesignLinkLabel } from '../design/model/workspaceLinks';
import type { EntityKind, ShowToast } from '../types/workspace';
import { cardLabel } from '../utils/workspaceText';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { stripWikiBrackets } from '../utils/wikiLinks';
import { BearPrompt } from './BearMascot';
import { useT } from '../i18n/translations';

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
  tone?: string;
  x: number;
  y: number;
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  compact,
  spaceId,
  onOpenItem,
  onToast,
}) => {
  const tr = useT();
  const { auth, syncMode, state, addConnection, deleteConnection } = useWorkspace();
  const [fromKey, setFromKey] = useState('');
  const [toKey, setToKey] = useState('');
  const [label, setLabel] = useState('');
  const [showDoneTasks, setShowDoneTasks] = useState(false);
  const [designs, setDesigns] = useState<DesignSummary[]>([]);

  const owner = auth.user?.id ?? 'local';
  const token = syncMode === 'convex' ? auth.sessionToken : null;
  useEffect(() => {
    let alive = true;
    const files = new DesignFiles(owner, token ? connectCloud(token) : null);
    files.list(spaceId)
      .then((res) => { if (alive) setDesigns(res.designs); })
      .catch(() => { if (alive) setDesigns([]); });
    return () => { alive = false; };
  }, [owner, token, spaceId]);

  const doneTaskCount = useMemo(
    () => state.todos.filter((t) => t.spaceId === spaceId && t.done).length,
    [state.todos, spaceId]
  );

  const { nodes, cardAliasToThoughtId } = useMemo(() => {
    const thoughts = (state.thoughts ?? []).filter((t) => t.spaceId === spaceId);
    const thoughtIdSet = new Set(thoughts.map((t) => t.id));
    const aliasMap = new Map<string, string>();
    const cards = state.canvasItems.filter((c) => {
      if (c.spaceId !== spaceId) return false;
      // One object, one identity: a note_ref card mirroring a Thought shares that Thought's single node.
      if (c.kind === 'note_ref' && c.refNoteId && thoughtIdSet.has(c.refNoteId)) {
        aliasMap.set(c.id, c.refNoteId);
        return false;
      }
      return true;
    });
    const todos = state.todos.filter((t) => t.spaceId === spaceId && (showDoneTasks || !t.done));

    const list: Omit<GraphNode, 'x' | 'y'>[] = [
      ...thoughts.map((t) => ({ id: t.id, type: 'thought' as const, title: thoughtHeadline(t), tone: 'cobalt' })),
      ...cards.map((c) => ({
        id: c.id,
        type: 'canvas_item' as const,
        title: stripWikiBrackets(cardLabel(c, tr('board.photoTitle'), tr('board.untitledCard'))),
        tone: 'paper',
      })),
      ...todos.map((t) => ({ id: t.id, type: 'todo' as const, title: stripWikiBrackets(t.title), tone: 'mint' })),
      ...designs.map((d) => ({ id: d.id, type: 'design' as const, title: d.name || tr('nav.design'), tone: 'orchid' })),
    ];

    // Preserve readable targets on narrow screens and avoid crowding a single ring.
    if (compact || list.length > 10) {
      return {
        cardAliasToThoughtId: aliasMap,
        nodes: list.map((item, i) => ({
          ...item,
          x: i % 2 === 0 ? 172 : 688,
          y: 36 + Math.floor(i / 2) * 64,
        })),
      };
    }

    const centerX = 430;
    const centerY = 235;
    const rx = 315;
    const ry = 170;

    return {
      cardAliasToThoughtId: aliasMap,
      nodes: list.map((item, idx) => {
        const angle = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
        return {
          ...item,
          x: Math.round(centerX + Math.cos(angle) * rx),
          y: Math.round(centerY + Math.sin(angle) * ry),
        };
      }),
    };
  }, [state.thoughts, state.canvasItems, state.todos, designs, spaceId, compact, showDoneTasks, tr]);

  const columns = compact || nodes.length > 10;
  const graphHeight = columns ? Math.ceil(nodes.length / 2) * 64 : 470;

  const edges = useMemo(() => {
    const nodeIds = new Set(nodes.map((n) => n.id));
    const list: { id: string; fromId: string; toId: string; label?: string; removable: boolean }[] = [];
    const seenPairs = new Set<string>();
    const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const resolveId = (id: string) => cardAliasToThoughtId.get(id) ?? id;

    for (const c of state.connections) {
      const fromId = resolveId(c.fromId);
      const toId = resolveId(c.toId);
      if (fromId === toId) continue;
      if (nodeIds.has(fromId) && nodeIds.has(toId)) {
        const key = pairKey(fromId, toId);
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        list.push({ id: c.id, fromId, toId, label: c.label, removable: true });
      }
    }
    for (const t of state.todos) {
      if (t.spaceId === spaceId && t.linkedNoteId && nodeIds.has(t.id) && nodeIds.has(t.linkedNoteId)) {
        const key = pairKey(t.id, t.linkedNoteId);
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        list.push({
          id: `implicit-todo-${t.id}`,
          fromId: t.id,
          toId: t.linkedNoteId,
          label: tr('map.taskLink'),
          removable: false,
        });
      }
    }
    for (const cp of state.commonplace) {
      if (cp.spaceId === spaceId && cp.linkedNoteId && nodeIds.has(cp.id) && nodeIds.has(cp.linkedNoteId)) {
        const key = pairKey(cp.id, cp.linkedNoteId);
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        list.push({
          id: `implicit-cp-${cp.id}`,
          fromId: cp.id,
          toId: cp.linkedNoteId,
          label: tr('map.sourceQuote'),
          removable: false,
        });
      }
    }
    return list;
  }, [nodes, cardAliasToThoughtId, state.connections, state.todos, state.commonplace, spaceId]);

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
      onToast(tr('toast.alreadyLinked'));
      return;
    }
    addConnection(spaceId, fromNode.id, fromNode.type, toNode.id, toNode.type, label.trim() || 'linked');
    setFromKey('');
    setToKey('');
    setLabel('');
    onToast(tr('toast.linked'));
  };

  const legend = ([['thought', 'cobalt', FileText, 'find.kindThought'], ['todo', 'mint', CheckSquare, 'find.kindTask'], ['canvas_item', 'paper', LayoutGrid, 'map.card'], ['design', 'orchid', PenTool, 'nav.design']] as const)
    .filter(([type]) => nodes.some((n) => n.type === type));

  const handleNodeClick = (node: GraphNode) => onOpenItem(node.type, node.id);

  const options = ([
    ['thought', tr('nav.thoughts')], ['todo', tr('nav.tasks')], ['canvas_item', tr('nav.canvas')], ['design', tr('nav.design')],
  ] as [EntityKind, string][]).flatMap(([type, group]) => nodes.filter(n => n.type === type)
    .map(n => ({ value: n.id, label: n.title, group })));

  return (
    <section className="connections-layout" aria-label={tr('nav.map')}>
      <div className="connections-container">
        <header className="connections-header">
          <div>
            <h2>{tr('nav.map')}</h2>
            <p className="muted-hint">
              {tr('map.subtitle')}
              {doneTaskCount > 0 && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setShowDoneTasks((v) => !v)}
                  >
                    {showDoneTasks ? tr('map.hideDone') : tr('map.showDone', { count: doneTaskCount })}
                  </button>
                </>
              )}
            </p>
          </div>
          <form className="connection-creator" onSubmit={handleConnect}>
            <span className="connection-creator__word" aria-hidden="true">{tr('map.connect')}</span>
            <StudioSelect
              className="field-select"
              aria-label={tr('map.first')}
              value={fromKey}
              onChange={setFromKey}
              options={[
                { value: '', label: tr('map.pick') },
                ...options,
              ]}
            />
            <span className="connection-creator__word" aria-hidden="true">{tr('map.with')}</span>
            <StudioSelect
              className="field-select"
              aria-label={tr('map.second')}
              value={toKey}
              onChange={setToKey}
              options={[
                { value: '', label: tr('map.pick') },
                ...options,
              ]}
            />
            <input
              type="text"
              autoComplete="off"
              className="field-input"
              placeholder={tr('map.whyPlaceholder')}
              aria-label={tr('map.whyPlaceholder')}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!fromKey || !toKey || fromKey === toKey}
            >
              <Link2 size={15} />
              <span>{tr('map.linkBtn')}</span>
            </button>
          </form>
        </header>

        {legend.length > 0 && (
          <ul className="map-legend" aria-label={tr('map.legend')}>
            {legend.map(([type, tone, Icon, key]) => <li key={type}><span className={`map-legend__sign graph-node--tone-${tone}`}><Icon size={12} aria-hidden="true" /></span>{tr(key)}</li>)}
          </ul>
        )}

        <div className="graph-stage">
          {nodes.length === 0 ? (
            <div className="empty-panel empty-panel--center">
              <BearPrompt mood="calm" size={44} line={tr('bear.emptyMap')} />
            </div>
          ) : (
            <div
              className={`graph-diagram ${columns ? 'is-columnar' : ''}`}
              style={{ height: graphHeight }}
              role="group"
              aria-label={tr('aria.connectedDiagram')}
            >
              <svg viewBox={`0 0 860 ${graphHeight}`} preserveAspectRatio="none" aria-hidden="true">
                {edges.map((edge, edgeIdx) => {
                  const a = nodes.find((n) => n.id === edge.fromId);
                  const b = nodes.find((n) => n.id === edge.toId);
                  if (!a || !b) return null;
                  // Nodes occupy left [16..328] and right [532..844]; route every edge strictly inside
                  // the center gutter [334..526] with crisp stepped lanes for same-column links (no bulging loops).
                  const start = columns ? (a.x < 430 ? 328 : 532) : a.x;
                  const end = columns ? (b.x < 430 ? 328 : 532) : b.x;
                  const sameCol = columns && start === end;
                  const laneOffset = 22 + (edgeIdx % 4) * 16;
                  const gutterX = start < 430 ? start + laneOffset : start - laneOffset;
                  const path = columns
                    ? sameCol
                      ? `M${start} ${a.y} L${gutterX} ${a.y} L${gutterX} ${b.y} L${end} ${b.y}`
                      : `M${start} ${a.y} C430 ${a.y} 430 ${b.y} ${end} ${b.y}`
                    : `M${start} ${a.y} L${end} ${b.y}`;
                  return (
                    <path
                      key={edge.id}
                      d={path}
                      strokeLinejoin="round"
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
                  className={`graph-node graph-node--${node.type} ${node.tone ? `graph-node--tone-${node.tone}` : ''}`}
                  onClick={() => handleNodeClick(node)}
                >
                  <span>{node.title || tr('common.untitled')}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="connections-table-wrap">
          <h3>{tr('map.linksCount', { count: edges.length })}</h3>
          {edges.length === 0 ? (
            <p className="muted-hint">{tr('map.noLinks')}</p>
          ) : (
            <ul className="connections-list">
              {edges.map((edge) => {
                const a = nodes.find((n) => n.id === edge.fromId);
                const b = nodes.find((n) => n.id === edge.toId);
                if (!a || !b) return null;
                const IconA =
                  a.type === 'note' || a.type === 'thought'
                    ? FileText
                    : a.type === 'todo'
                    ? CheckSquare
                    : a.type === 'design'
                    ? PenTool
                    : a.type === 'commonplace'
                    ? BookOpen
                    : LayoutGrid;
                const IconB =
                  b.type === 'note' || b.type === 'thought'
                    ? FileText
                    : b.type === 'todo'
                    ? CheckSquare
                    : b.type === 'design'
                    ? PenTool
                    : b.type === 'commonplace'
                    ? BookOpen
                    : LayoutGrid;

                const cleanBadge = !edge.label || edge.label === 'linked'
                  ? tr('map.linkedChip')
                  : parseDesignLinkLabel(edge.label).display;

                return (
                  <li key={edge.id} className="connection-row">
                    <button type="button" className="connection-entity" onClick={() => handleNodeClick(a)}>
                      <IconA size={14} />
                      <span>{a.title}</span>
                    </button>
                    <span className="connection-badge">
                      {cleanBadge}
                    </span>
                    <button type="button" className="connection-entity" onClick={() => handleNodeClick(b)}>
                      <IconB size={14} />
                      <span>{b.title}</span>
                    </button>
                    {edge.removable && (
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        aria-label={tr('aria.removeLink')}
                        onClick={() => onToast(tr('toast.linkRemoved'), deleteConnection(edge.id))}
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

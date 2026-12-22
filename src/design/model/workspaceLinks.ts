import type { Connection } from '../../types/workspace.ts';

export interface ParsedDesignLink {
  nodeId: string | null;
  display: string;
}

export interface DesignEntityLink {
  connectionId: string;
  designId: string;
  nodeId: string | null;
  display: string;
}

export interface DesignLayerLink {
  connectionId: string;
  nodeId: string | null;
  targetKind: 'thought' | 'todo';
  targetId: string;
  display: string;
}

/** Encodes a design-layer connection label fitting cleanly inside Convex's 120-char connection label limit. */
export function encodeDesignLinkLabel(designName: string, nodeId?: string | null, nodeName?: string | null): string {
  const cleanDesign = designName.trim().slice(0, 40) || 'Design';
  const cleanNode = (nodeName ?? '').trim().slice(0, 40);
  const display = cleanNode ? `${cleanDesign} · ${cleanNode}` : cleanDesign;
  if (!nodeId) return display.slice(0, 120);
  return `n:${nodeId.slice(0, 32)}|${display}`.slice(0, 120);
}

/** Parses an encoded connection label into optional target layer id + clean human label. */
export function parseDesignLinkLabel(label?: string): ParsedDesignLink {
  if (!label) return { nodeId: null, display: 'Design' };
  const m = /^n:([^|]+)\|(.*)$/.exec(label);
  if (m) {
    return { nodeId: m[1] || null, display: m[2].trim() || 'Design' };
  }
  return { nodeId: null, display: label.trim() || 'Design' };
}

/** Encodes a design + optional layer id into a single string for `openItem('design', target, spaceId)`. */
export function encodeDesignTarget(designId: string, nodeId?: string | null): string {
  return nodeId ? `${designId}::${nodeId}` : designId;
}

/** Splits an encoded design navigation target back into `{ designId, nodeId }`. */
export function parseDesignTarget(target: string): { designId: string; nodeId: string | null } {
  const idx = target.indexOf('::');
  if (idx === -1) return { designId: target, nodeId: null };
  return { designId: target.slice(0, idx), nodeId: target.slice(idx + 2) || null };
}

/** Lists all note/todo connections pointing to `designId` inside `spaceId`. */
export function linksForDesign(connections: Connection[], designId: string, spaceId?: string): DesignLayerLink[] {
  const out: DesignLayerLink[] = [];
  for (const c of connections) {
    if (spaceId && c.spaceId !== spaceId) continue;
    const isFrom = c.fromType === 'design' && c.fromId === designId;
    const isTo = c.toType === 'design' && c.toId === designId;
    if (!isFrom && !isTo) continue;
    const rawKind = isFrom ? c.toType : c.fromType;
    const targetId = isFrom ? c.toId : c.fromId;
    if (rawKind !== 'thought' && rawKind !== 'note' && rawKind !== 'commonplace' && rawKind !== 'todo') continue;
    const parsed = parseDesignLinkLabel(c.label);
    out.push({
      connectionId: c.id,
      nodeId: parsed.nodeId,
      targetKind: rawKind === 'todo' ? 'todo' : 'thought',
      targetId,
      display: parsed.display,
    });
  }
  return out;
}

/** Lists all design (and optional layer) connections attached to a given note or todo id. */
export function designLinksForEntity(connections: Connection[], entityId: string, spaceId?: string): DesignEntityLink[] {
  const out: DesignEntityLink[] = [];
  for (const c of connections) {
    if (spaceId && c.spaceId !== spaceId) continue;
    if (c.fromId === entityId && c.toType === 'design') {
      const parsed = parseDesignLinkLabel(c.label);
      out.push({ connectionId: c.id, designId: c.toId, nodeId: parsed.nodeId, display: parsed.display });
    } else if (c.toId === entityId && c.fromType === 'design') {
      const parsed = parseDesignLinkLabel(c.label);
      out.push({ connectionId: c.id, designId: c.fromId, nodeId: parsed.nodeId, display: parsed.display });
    }
  }
  return out;
}

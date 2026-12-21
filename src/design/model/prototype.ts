import { childrenOf, newId, worldBounds, worldMatrix, type Edit, type Nodes } from './document.ts';
import { applyTo, invert, transformRect } from './geometry.ts';
import type { DesignDocument, DesignNode, Interaction, InteractionAction, InteractionTrigger, Rect, TransitionKind } from './types.ts';

/*
 * Pure prototyping & presentation helpers: top-level screen frames, hotspot hit-boxes,
 * interaction CRUD, and navigation history reducer. Zero React/DOM/CanvasKit imports.
 */

export interface PrototypeLink {
  fromId: string;
  interaction: Interaction;
  targetFrameId: string;
}

export interface Hotspot {
  nodeId: string;
  name: string;
  rect: Rect; // Coordinates relative to the screen frame (0..frame.width, 0..frame.height)
  interaction: Interaction;
}

/** Top-level visible frames on a page, ordered left-to-right then top-to-bottom for presentation. */
export function screenFramesOf(doc: DesignDocument, pageId: string): DesignNode[] {
  return childrenOf(doc.nodes, pageId)
    .filter((n) => n.type === 'frame' && n.visible && !n.variantSet)
    .sort((a, b) => (Math.abs(a.y - b.y) > 120 ? a.y - b.y : a.x - b.x));
}

/** All prototype links whose source and target exist on `pageId`. */
export function prototypeLinksOf(doc: DesignDocument, pageId: string): PrototypeLink[] {
  const screens = new Set(screenFramesOf(doc, pageId).map((f) => f.id));
  const out: PrototypeLink[] = [];
  const walk = (parentId: string) => {
    for (const n of childrenOf(doc.nodes, parentId)) {
      if (!n.visible) continue;
      if (n.interactions?.length) {
        for (const interaction of n.interactions) {
          if (interaction.targetFrameId && screens.has(interaction.targetFrameId)) {
            out.push({ fromId: n.id, interaction, targetFrameId: interaction.targetFrameId });
          }
        }
      }
      if (n.type === 'frame' || n.type === 'group') walk(n.id);
    }
  };
  walk(pageId);
  return out;
}

/** Computes clickable/hoverable hotspot rectangles inside one top-level screen frame. */
export function hotspotsInFrame(nodes: Nodes, frameId: string): Hotspot[] {
  const frame = nodes[frameId];
  if (!frame) return [];
  const toFrame = invert(worldMatrix(nodes, frameId));
  const out: Hotspot[] = [];

  const visit = (id: string) => {
    const n = nodes[id];
    if (!n || !n.visible) return;
    if (n.interactions?.length) {
      const world = worldBounds(nodes, n.id);
      const local = transformRect(toFrame, world);
      for (const interaction of n.interactions) {
        if (interaction.action === 'back' || (interaction.targetFrameId && nodes[interaction.targetFrameId])) {
          out.push({ nodeId: n.id, name: n.name, rect: local, interaction });
        }
      }
    }
    if (n.type === 'frame' || n.type === 'group') {
      for (const kid of childrenOf(nodes, id)) visit(kid.id);
    }
  };
  visit(frameId);
  return out;
}

export function addInteraction(
  edit: Edit,
  nodeId: string,
  spec: { trigger?: InteractionTrigger; action?: InteractionAction; targetFrameId?: string; transition?: TransitionKind },
): string {
  const n = edit.nodes[nodeId];
  if (!n) return '';
  const id = newId();
  const next: Interaction = {
    id,
    trigger: spec.trigger ?? 'click',
    action: spec.action ?? 'navigate',
    ...(spec.targetFrameId ? { targetFrameId: spec.targetFrameId } : {}),
    transition: spec.transition ?? 'dissolve',
  };
  edit.patch(nodeId, { interactions: [...(n.interactions ?? []), next] });
  return id;
}

export function patchInteraction(edit: Edit, nodeId: string, interactionId: string, change: Partial<Omit<Interaction, 'id'>>): void {
  const n = edit.nodes[nodeId];
  if (!n?.interactions) return;
  edit.patch(nodeId, {
    interactions: n.interactions.map((item) => (item.id === interactionId ? { ...item, ...change } : item)),
  });
}

export function removeInteraction(edit: Edit, nodeId: string, interactionId: string): void {
  const n = edit.nodes[nodeId];
  if (!n?.interactions) return;
  const next = n.interactions.filter((item) => item.id !== interactionId);
  edit.patch(nodeId, { interactions: next.length ? next : undefined });
}

/** Connector start point (right-center of node) and end point (left-center of target frame) in page coordinates. */
export function connectorEndpoints(nodes: Nodes, fromId: string, toId: string): { from: { x: number; y: number }; to: { x: number; y: number } } | null {
  const a = nodes[fromId];
  const b = nodes[toId];
  if (!a || !b) return null;
  const ab = worldBounds(nodes, fromId);
  const bb = worldBounds(nodes, toId);
  const fromRight = bb.x + bb.width / 2 >= ab.x + ab.width / 2;
  return {
    from: { x: fromRight ? ab.x + ab.width : ab.x, y: ab.y + ab.height / 2 },
    to: { x: fromRight ? bb.x : bb.x + bb.width, y: bb.y + bb.height / 2 },
  };
}

export interface PlayerState {
  stack: string[];
  overlayId: string | null;
  transition: TransitionKind;
}

export function stepPrototype(state: PlayerState, interaction: Interaction): PlayerState {
  if (interaction.action === 'back') {
    if (state.overlayId) return { ...state, overlayId: null, transition: interaction.transition };
    if (state.stack.length <= 1) return state;
    return { stack: state.stack.slice(0, -1), overlayId: null, transition: interaction.transition };
  }
  if (!interaction.targetFrameId) return state;
  if (interaction.action === 'overlay') {
    return { ...state, overlayId: interaction.targetFrameId, transition: interaction.transition };
  }
  return {
    stack: [...state.stack, interaction.targetFrameId],
    overlayId: null,
    transition: interaction.transition,
  };
}

/** Converts a pointer point in screen-frame space back to normalized [0..1] for responsive scaling. */
export const pointInBox = (p: { x: number; y: number }, r: Rect): boolean =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;

export const mapToLocal = (nodes: Nodes, frameId: string, pagePt: { x: number; y: number }) =>
  applyTo(invert(worldMatrix(nodes, frameId)), pagePt);

import type { DesignNode } from './types.ts';

/*
 * How the layers in one frame or group hold on to each other. The canvas, the exports and clicking all
 * walk this list, so a mask means the same thing everywhere.
 */

export type Run =
  | { kind: 'plain'; node: DesignNode }
  /** `masks` work together: what one of them shows, shows. */
  | { kind: 'mask'; masks: DesignNode[]; content: DesignNode[] }
  | { kind: 'clip'; base: DesignNode; clipped: DesignNode[] };

/**
 * Layers from back to front. A mask holds for whatever comes after it, up to the next mask. Masks right
 * next to each other are one mask. Hidden layers don't mask, and a mask that is switched off isn't drawn.
 */
export function runsOf(list: DesignNode[]): Run[] {
  const plain = (nodes: DesignNode[]): Run[] => {
    const out: Run[] = [];
    for (const node of nodes) {
      const last = out[out.length - 1];
      if (!node.clipBelow || !last) out.push({ kind: 'plain', node });
      else if (last.kind === 'clip') last.clipped.push(node);
      else if (last.kind === 'plain') out[out.length - 1] = { kind: 'clip', base: last.node, clipped: [node] };
    }
    return out;
  };
  const out: Run[] = [];
  let free: DesignNode[] = [];
  let held: Extract<Run, { kind: 'mask' }> | null = null;
  const settle = () => { out.push(...plain(free)); free = []; };
  for (const node of list) {
    if (node.mask && node.maskOff) continue;
    if (node.mask && node.visible) {
      settle();
      if (held && !held.content.length && sameKind(held.masks[0], node)) held.masks.push(node);
      else out.push(held = { kind: 'mask', masks: [node], content: [] });
    } else if (held) held.content.push(node);
    else free.push(node);
  }
  settle();
  return out;
}

const sameKind = (a: DesignNode, b: DesignNode): boolean => (a.maskMode ?? 'alpha') === (b.maskMode ?? 'alpha') && !!a.maskInvert === !!b.maskInvert;

/** Nothing here masks or clips, so the layers can simply be drawn one after the other. */
export const isPlainList = (list: DesignNode[]): boolean => !list.some((n) => n.mask || n.clipBelow);

/** The layer a clipped one sits on, or null when there is nothing below it. */
export function clipBase(siblings: DesignNode[], id: string): DesignNode | null {
  const at = siblings.findIndex((n) => n.id === id);
  for (let i = at - 1; i >= 0; i--) if (!siblings[i].clipBelow) return siblings[i].mask ? null : siblings[i];
  return null;
}

/** The masks that hide parts of this layer. */
export function masksOver(siblings: DesignNode[], id: string): DesignNode[] {
  for (const run of runsOf(siblings)) if (run.kind === 'mask' && run.content.some((n) => n.id === id)) return run.masks;
  return [];
}

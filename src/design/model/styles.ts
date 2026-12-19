import { ancestorsOf, hasChildren, newId, type Edit, type Nodes } from './document.ts';
import { byOrder, orderBetween } from './order.ts';
import type { ColorStyle, DesignNode, DesignStyles, Paint, TextLook } from './types.ts';

/*
 * Named colors and text styles. A layer keeps both the link and the resolved value, so drawing
 * and export read plain values; after each edit the linked ones are brought up to date here.
 * Colors have one value per mode (say light and dark), and a frame can pick the mode for
 * everything in it.
 */

export const sorted = <T extends { id: string; order: string }>(map: Record<string, T>): T[] => Object.values(map).sort(byOrder);
const next = (map: Record<string, { order: string }>): string =>
  orderBetween(Object.values(map).map((v) => v.order).sort().at(-1) ?? null, null);

export const emptyStyles = (): DesignStyles => ({ modes: { base: { id: 'base', name: 'Light', order: 'V' } }, colors: {}, texts: {} });
export const firstMode = (styles: DesignStyles): string => sorted(styles.modes)[0].id;

/** The mode a layer is shown in: its own, or that of the nearest frame that picked one. */
export function modeOf(nodes: Nodes, styles: DesignStyles, id: string): string {
  const found = [id, ...ancestorsOf(nodes, id)].find((a) => nodes[a]?.mode && styles.modes[nodes[a].mode!]);
  return found ? nodes[found].mode! : firstMode(styles);
}

export const colorIn = (styles: DesignStyles, color: ColorStyle, mode: string): string => color.values[mode] ?? color.values[firstMode(styles)] ?? '#000000';

/** The part of a text's settings that a text style decides. Alignment stays with the layer. */
export const lookOf = (n: DesignNode): TextLook => {
  const { fontFamily, fontWeight, fontSize, lineHeight, letterSpacing, italic } = n.textStyle!;
  return { fontFamily, fontWeight, fontSize, lineHeight, letterSpacing, italic };
};

/** Text styles change how big text is, so this runs before anything is measured. */
export function applyTextStyles(edit: Edit, ids: Iterable<string>): void {
  const all = edit.styles.texts !== edit.base.styles.texts;
  for (const id of all ? Object.keys(edit.nodes) : ids) {
    const n = edit.nodes[id];
    if (!n?.textStyleId) continue;
    const style = edit.styles.texts[n.textStyleId];
    if (!style) edit.patch(id, { textStyleId: undefined });
    else if ((Object.keys(style.look) as (keyof TextLook)[]).some((k) => style.look[k] !== n.textStyle![k])) {
      edit.patch(id, { textStyle: { ...n.textStyle!, ...style.look } });
    }
  }
}

/** Runs last: which mode applies depends on where a layer ended up. */
export function applyColors(edit: Edit, ids: Iterable<string>): void {
  const { styles, base } = edit;
  const check = new Set<string>();
  if (styles !== base.styles) Object.keys(edit.nodes).forEach((id) => check.add(id));
  else {
    for (const id of ids) {
      const n = edit.nodes[id];
      if (!n) continue;
      check.add(id);
      const before = base.nodes[id];
      // Moving a frame, or changing its mode, can change the mode of everything in it.
      if (hasChildren(n) && (!before || before.mode !== n.mode || before.parentId !== n.parentId)) edit.descendants(id).forEach((d) => check.add(d.id));
    }
  }
  for (const id of check) {
    const n = edit.nodes[id];
    if (!n) continue;
    if (n.mode && !styles.modes[n.mode]) edit.patch(id, { mode: undefined });
    let mode = '';
    const resolve = (paints: Paint[]): Paint[] => {
      if (!paints.some((p) => p.type === 'solid' && p.style)) return paints;
      mode ||= modeOf(edit.nodes, styles, id);
      let changed = false;
      const out = paints.map((p) => {
        if (p.type !== 'solid' || !p.style) return p;
        const color = styles.colors[p.style];
        const value = color ? colorIn(styles, color, mode) : p.color;
        if (color && value === p.color) return p;
        changed = true;
        const { style: _gone, ...plain } = p;
        return color ? { ...p, color: value } : plain;
      });
      return changed ? out : paints;
    };
    edit.patch(id, { fills: resolve(n.fills), strokes: resolve(n.strokes) });
  }
}

// ---------------------------------------------------------------- changing the styles themselves

const set = (edit: Edit, change: Partial<DesignStyles>): void => { edit.styles = { ...edit.styles, ...change }; };
const without = <T,>(map: Record<string, T>, id: string): Record<string, T> => {
  const { [id]: _gone, ...rest } = map;
  return rest;
};

export function addColor(edit: Edit, name: string, value: string): string {
  const id = newId();
  set(edit, { colors: { ...edit.styles.colors, [id]: { id, name, order: next(edit.styles.colors), values: { [firstMode(edit.styles)]: value } } } });
  return id;
}

export function patchColor(edit: Edit, id: string, change: { name?: string; mode?: string; value?: string }): void {
  const color = edit.styles.colors[id];
  if (!color) return;
  const values = change.mode && change.value ? { ...color.values, [change.mode]: change.value } : color.values;
  set(edit, { colors: { ...edit.styles.colors, [id]: { ...color, name: change.name ?? color.name, values } } });
}

/** Layers that used it keep the color they had. */
export const removeColor = (edit: Edit, id: string): void => set(edit, { colors: without(edit.styles.colors, id) });

/** New modes start out looking like the first one. */
export function addMode(edit: Edit, name: string): string {
  const id = newId();
  const from = firstMode(edit.styles);
  const colors = Object.fromEntries(Object.values(edit.styles.colors).map((c) => [c.id, { ...c, values: { ...c.values, [id]: colorIn(edit.styles, c, from) } }]));
  set(edit, { modes: { ...edit.styles.modes, [id]: { id, name, order: next(edit.styles.modes) } }, colors });
  return id;
}

export const renameMode = (edit: Edit, id: string, name: string): void =>
  set(edit, { modes: { ...edit.styles.modes, [id]: { ...edit.styles.modes[id], name } } });

/** The last mode can't be removed. */
export function removeMode(edit: Edit, id: string): void {
  if (Object.keys(edit.styles.modes).length < 2) return;
  const modes = without(edit.styles.modes, id);
  const heir = sorted(modes)[0].id;
  const colors = Object.fromEntries(Object.values(edit.styles.colors).map((c) => [c.id, {
    ...c, values: { [heir]: colorIn(edit.styles, c, heir), ...without(c.values, id) },
  }]));
  set(edit, { modes, colors });
}

export function addTextStyle(edit: Edit, name: string, look: TextLook): string {
  const id = newId();
  set(edit, { texts: { ...edit.styles.texts, [id]: { id, name, order: next(edit.styles.texts), look } } });
  return id;
}

export function patchTextStyle(edit: Edit, id: string, change: { name?: string; look?: TextLook }): void {
  const style = edit.styles.texts[id];
  if (style) set(edit, { texts: { ...edit.styles.texts, [id]: { ...style, ...change } } });
}

export const removeTextStyle = (edit: Edit, id: string): void => set(edit, { texts: without(edit.styles.texts, id) });

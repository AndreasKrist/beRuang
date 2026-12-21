import { ancestorsOf, hasChildren, newId, type Edit, type Nodes } from './document.ts';
import { byOrder, orderBetween } from './order.ts';
import type {
  ColorStyle, DesignNode, DesignStyles, Effect, NodeTokenRefs, NumberToken, NumberTokenGroup, Paint, ShadowToken, TextLook,
} from './types.ts';

/*
 * Named colors and text styles. A layer keeps both the link and the resolved value, so drawing
 * and export read plain values; after each edit the linked ones are brought up to date here.
 * Colors have one value per mode (say light and dark), and a frame can pick the mode for
 * everything in it.
 */

export const sorted = <T extends { id: string; order: string }>(map: Record<string, T>): T[] => Object.values(map).sort(byOrder);
const next = (map: Record<string, { order: string }>): string =>
  orderBetween(Object.values(map).map((v) => v.order).sort().at(-1) ?? null, null);

export const emptyStyles = (): DesignStyles => ({
  modes: { base: { id: 'base', name: 'Light', order: 'V' } },
  colors: {},
  texts: {},
  numbers: {},
  shadows: {},
});
export const numberTokens = (styles: DesignStyles, group?: NumberTokenGroup): NumberToken[] =>
  sorted(styles.numbers ?? {}).filter((t) => !group || t.group === group);
export const shadowTokens = (styles: DesignStyles): ShadowToken[] => sorted(styles.shadows ?? {});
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

/** Resolves spacing, radius, and shadow token bindings before layout settles. */
export function applyTokens(edit: Edit, ids: Iterable<string>): void {
  const numbers = edit.styles.numbers ?? {};
  const shadows = edit.styles.shadows ?? {};
  const stylesChanged = edit.styles.numbers !== edit.base.styles.numbers || edit.styles.shadows !== edit.base.styles.shadows;
  for (const id of stylesChanged ? Object.keys(edit.nodes) : ids) {
    const n = edit.nodes[id];
    const refs = n?.tokenRefs;
    if (!n || !refs) continue;
    const nextRefs: NodeTokenRefs = { ...refs };
    const patch: Partial<DesignNode> = {};
    let refsChanged = false;

    if (refs.radius) {
      const tok = numbers[refs.radius];
      if (!tok || tok.group !== 'radius') {
        delete nextRefs.radius;
        refsChanged = true;
      } else {
        const v = Math.max(0, tok.value);
        if (n.radius.some((r) => r !== v)) patch.radius = [v, v, v, v];
      }
    }

    if (refs.gap) {
      const tok = numbers[refs.gap];
      if (!n.layout || !tok || tok.group !== 'spacing') {
        delete nextRefs.gap;
        refsChanged = true;
      } else {
        const v = Math.max(0, tok.value);
        if (n.layout.gap !== v) patch.layout = { ...(patch.layout ?? n.layout), gap: v };
      }
    }

    if (refs.padding) {
      if (!n.layout) {
        delete nextRefs.padding;
        refsChanged = true;
      } else {
        const curLayout = patch.layout ?? n.layout;
        const pad: [number, number, number, number] = [...curLayout.padding];
        const nextPadRefs: [string?, string?, string?, string?] = [...refs.padding];
        let padChanged = false;
        let padRefChanged = false;
        for (let i = 0; i < 4; i++) {
          const tid = nextPadRefs[i];
          if (!tid) continue;
          const tok = numbers[tid];
          if (!tok || tok.group !== 'spacing') {
            nextPadRefs[i] = undefined;
            padRefChanged = true;
          } else {
            const v = Math.max(0, tok.value);
            if (pad[i] !== v) {
              pad[i] = v;
              padChanged = true;
            }
          }
        }
        if (padChanged) patch.layout = { ...curLayout, padding: pad };
        if (padRefChanged) {
          if (nextPadRefs.some(Boolean)) nextRefs.padding = nextPadRefs;
          else delete nextRefs.padding;
          refsChanged = true;
        }
      }
    }

    if (refs.shadow) {
      const tok = shadows[refs.shadow];
      if (!tok) {
        delete nextRefs.shadow;
        refsChanged = true;
      } else {
        const cloned = tok.effects.map((e) => ({ ...e }));
        if (JSON.stringify(n.effects) !== JSON.stringify(cloned)) patch.effects = cloned;
      }
    }

    if (refsChanged) {
      const hasAny = Boolean(nextRefs.radius || nextRefs.gap || nextRefs.shadow || nextRefs.padding?.some(Boolean));
      patch.tokenRefs = hasAny ? nextRefs : undefined;
    }
    if (Object.keys(patch).length) edit.patch(id, patch);
  }
}

export const removeTextStyle = (edit: Edit, id: string): void => set(edit, { texts: without(edit.styles.texts, id) });

export function addNumberToken(edit: Edit, name: string, group: NumberTokenGroup, value: number): string {
  const id = newId();
  const numbers = edit.styles.numbers ?? {};
  set(edit, {
    numbers: {
      ...numbers,
      [id]: { id, name: name.trim() || (group === 'radius' ? 'Radius' : 'Space'), group, order: next(numbers), value: Math.max(0, value) },
    },
  });
  return id;
}

export function patchNumberToken(edit: Edit, id: string, change: { name?: string; value?: number }): void {
  const numbers = edit.styles.numbers ?? {};
  const tok = numbers[id];
  if (!tok) return;
  set(edit, {
    numbers: {
      ...numbers,
      [id]: {
        ...tok,
        name: change.name !== undefined ? (change.name.trim() || tok.name) : tok.name,
        value: change.value !== undefined ? Math.max(0, change.value) : tok.value,
      },
    },
  });
}

export function removeNumberToken(edit: Edit, id: string): void {
  set(edit, { numbers: without(edit.styles.numbers ?? {}, id) });
}

export function addShadowToken(edit: Edit, name: string, effects: Effect[]): string {
  const id = newId();
  const shadows = edit.styles.shadows ?? {};
  const clean = effects.map((e) => ({ ...e, id: e.id || newId() }));
  set(edit, {
    shadows: {
      ...shadows,
      [id]: { id, name: name.trim() || 'Shadow', order: next(shadows), effects: clean },
    },
  });
  return id;
}

export function patchShadowToken(edit: Edit, id: string, change: { name?: string; effects?: Effect[] }): void {
  const shadows = edit.styles.shadows ?? {};
  const tok = shadows[id];
  if (!tok) return;
  set(edit, {
    shadows: {
      ...shadows,
      [id]: {
        ...tok,
        name: change.name !== undefined ? (change.name.trim() || tok.name) : tok.name,
        effects: change.effects ? change.effects.map((e) => ({ ...e })) : tok.effects,
      },
    },
  });
}

export function removeShadowToken(edit: Edit, id: string): void {
  set(edit, { shadows: without(edit.styles.shadows ?? {}, id) });
}

/** Merges a Space Design System token snapshot into this file in one undoable Edit step. */
export function syncSpaceTokens(edit: Edit, spaceStyles: DesignStyles, revision?: number): void {
  const modes = { ...edit.styles.modes, ...spaceStyles.modes };
  const colors = { ...edit.styles.colors, ...spaceStyles.colors };
  const texts = { ...edit.styles.texts, ...spaceStyles.texts };
  const numbers = { ...(edit.styles.numbers ?? {}), ...(spaceStyles.numbers ?? {}) };
  const shadows = { ...(edit.styles.shadows ?? {}), ...(spaceStyles.shadows ?? {}) };
  edit.styles = { modes, colors, texts, numbers, shadows };
  if (revision !== undefined) edit.spaceTokensRevision = revision;
}

/** Imports hex swatches (e.g. from a Moodboard palette) as named Color styles, skipping exact duplicates. */
export function importPaletteColors(edit: Edit, swatches: string[], prefix = 'Palette'): string[] {
  const mode = firstMode(edit.styles);
  const existingHex = new Set(
    Object.values(edit.styles.colors).map((c) => colorIn(edit.styles, c, mode).toLowerCase()),
  );
  const created: string[] = [];
  let n = Object.keys(edit.styles.colors).length;
  for (const raw of swatches) {
    const hex = raw.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex) || existingHex.has(hex)) continue;
    existingHex.add(hex);
    n += 1;
    created.push(addColor(edit, `${prefix} ${n}`, hex.toUpperCase()));
  }
  return created;
}

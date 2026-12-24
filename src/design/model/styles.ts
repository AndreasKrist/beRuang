import { ancestorsOf, hasChildren, newId, type Edit, type Nodes } from './document.ts';
import { byOrder, orderBetween } from './order.ts';
import type {
  BooleanToken, ColorStyle, DesignNode, DesignStyles, Effect, LooseLook, NamedTextStyle, NodeTokenRefs, NumberToken, NumberTokenGroup, Paint, ShadowToken, TextLook,
} from './types.ts';

/*
 * Named colors, text styles, number/shadow tokens, and boolean tokens — with semantic → primitive
 * aliasing and cycle prevention. Layers always keep both the token link and the resolved value,
 * so drawing and export read plain values; after each edit linked layers are brought up to date.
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
  booleans: {},
});
export const numberTokens = (styles: DesignStyles, group?: NumberTokenGroup): NumberToken[] =>
  sorted(styles.numbers ?? {}).filter((t) => !group || t.group === group);
export const shadowTokens = (styles: DesignStyles): ShadowToken[] => sorted(styles.shadows ?? {});
export const booleanTokens = (styles: DesignStyles): BooleanToken[] => sorted(styles.booleans ?? {});
export const firstMode = (styles: DesignStyles): string => sorted(styles.modes)[0].id;

/** The mode a layer is shown in: its own, or that of the nearest frame that picked one. */
export function modeOf(nodes: Nodes, styles: DesignStyles, id: string): string {
  const found = [id, ...ancestorsOf(nodes, id)].find((a) => nodes[a]?.mode && styles.modes[nodes[a].mode!]);
  return found ? nodes[found].mode! : firstMode(styles);
}

// ---------------------------------------------------------------- alias resolution & cycle checks

/** Returns the active alias target id for a color in `mode` (inheriting from first mode if this mode has neither value nor alias). */
export function colorAliasIn(styles: DesignStyles, color: ColorStyle, mode: string): string | undefined {
  const direct = color.aliases?.[mode];
  if (direct && styles.colors[direct]) return direct;
  if (color.values[mode] !== undefined) return undefined;
  const fallback = color.aliases?.[firstMode(styles)];
  return fallback && styles.colors[fallback] ? fallback : undefined;
}

/** Resolves a ColorStyle (following semantic → primitive aliases with cycle protection). */
export function resolveColor(
  styles: DesignStyles,
  color: ColorStyle,
  mode: string,
): { value: string; chain: ColorStyle[]; directAliasId?: string; primitive: ColorStyle } {
  const chain: ColorStyle[] = [color];
  const visited = new Set<string>([color.id]);
  let cur = color;
  let directAliasId: string | undefined;

  for (let hop = 0; hop < 32; hop++) {
    const aliasId = colorAliasIn(styles, cur, mode);
    if (!aliasId || visited.has(aliasId)) break;
    const target = styles.colors[aliasId];
    if (!target) break;
    if (hop === 0) directAliasId = aliasId;
    visited.add(aliasId);
    chain.push(target);
    cur = target;
  }

  const baseMode = firstMode(styles);
  const value = cur.values[mode] ?? cur.values[baseMode] ?? color.values[mode] ?? color.values[baseMode] ?? '#000000';
  return { value, chain, directAliasId, primitive: cur };
}

export const colorIn = (styles: DesignStyles, color: ColorStyle, mode: string): string =>
  resolveColor(styles, color, mode).value;

/** True if pointing `fromId` at `targetId` in `mode` would form a self-reference or cycle. */
export function wouldCreateColorCycle(styles: DesignStyles, fromId: string, targetId: string, mode: string): boolean {
  if (fromId === targetId) return true;
  if (!styles.colors[targetId]) return true;
  const visited = new Set<string>([fromId]);
  let curId: string | undefined = targetId;
  for (let hop = 0; hop < 32 && curId; hop++) {
    if (visited.has(curId)) return true;
    visited.add(curId);
    const cur = styles.colors[curId];
    if (!cur) break;
    curId = colorAliasIn(styles, cur, mode);
  }
  return false;
}

/** Resolves a NumberToken (following aliasOf with cycle protection). */
export function resolveNumberToken(
  styles: DesignStyles,
  token: NumberToken,
): { value: number; chain: NumberToken[]; directAliasId?: string; primitive: NumberToken } {
  const numbers = styles.numbers ?? {};
  const chain: NumberToken[] = [token];
  const visited = new Set<string>([token.id]);
  let cur = token;
  let directAliasId: string | undefined;

  for (let hop = 0; hop < 32; hop++) {
    const aliasId = cur.aliasOf;
    if (!aliasId || visited.has(aliasId)) break;
    const target = numbers[aliasId];
    if (!target || target.group !== token.group) break;
    if (hop === 0) directAliasId = aliasId;
    visited.add(aliasId);
    chain.push(target);
    cur = target;
  }
  return { value: Math.max(0, cur.value), chain, directAliasId, primitive: cur };
}

export function wouldCreateNumberCycle(styles: DesignStyles, fromId: string, targetId: string): boolean {
  const numbers = styles.numbers ?? {};
  const from = numbers[fromId];
  const target = numbers[targetId];
  if (!from || !target || fromId === targetId || from.group !== target.group) return true;
  const visited = new Set<string>([fromId]);
  let curId: string | undefined = targetId;
  for (let hop = 0; hop < 32 && curId; hop++) {
    if (visited.has(curId)) return true;
    visited.add(curId);
    curId = numbers[curId]?.aliasOf;
  }
  return false;
}

/** Resolves a ShadowToken (following aliasOf with cycle protection). */
export function resolveShadowToken(
  styles: DesignStyles,
  token: ShadowToken,
): { effects: Effect[]; chain: ShadowToken[]; directAliasId?: string; primitive: ShadowToken } {
  const shadows = styles.shadows ?? {};
  const chain: ShadowToken[] = [token];
  const visited = new Set<string>([token.id]);
  let cur = token;
  let directAliasId: string | undefined;

  for (let hop = 0; hop < 32; hop++) {
    const aliasId = cur.aliasOf;
    if (!aliasId || visited.has(aliasId)) break;
    const target = shadows[aliasId];
    if (!target) break;
    if (hop === 0) directAliasId = aliasId;
    visited.add(aliasId);
    chain.push(target);
    cur = target;
  }
  return { effects: cur.effects, chain, directAliasId, primitive: cur };
}

export function wouldCreateShadowCycle(styles: DesignStyles, fromId: string, targetId: string): boolean {
  const shadows = styles.shadows ?? {};
  if (!shadows[fromId] || !shadows[targetId] || fromId === targetId) return true;
  const visited = new Set<string>([fromId]);
  let curId: string | undefined = targetId;
  for (let hop = 0; hop < 32 && curId; hop++) {
    if (visited.has(curId)) return true;
    visited.add(curId);
    curId = shadows[curId]?.aliasOf;
  }
  return false;
}

/** Active alias target id for a boolean token in `mode`. */
export function booleanAliasIn(styles: DesignStyles, token: BooleanToken, mode: string): string | undefined {
  const booleans = styles.booleans ?? {};
  const direct = token.aliases?.[mode];
  if (direct && booleans[direct]) return direct;
  if (token.values[mode] !== undefined) return undefined;
  const fallback = token.aliases?.[firstMode(styles)];
  return fallback && booleans[fallback] ? fallback : undefined;
}

/** Resolves a BooleanToken (following aliases with cycle protection). */
export function resolveBooleanToken(
  styles: DesignStyles,
  token: BooleanToken,
  mode: string,
): { value: boolean; chain: BooleanToken[]; directAliasId?: string; primitive: BooleanToken } {
  const booleans = styles.booleans ?? {};
  const chain: BooleanToken[] = [token];
  const visited = new Set<string>([token.id]);
  let cur = token;
  let directAliasId: string | undefined;

  for (let hop = 0; hop < 32; hop++) {
    const aliasId = booleanAliasIn(styles, cur, mode);
    if (!aliasId || visited.has(aliasId)) break;
    const target = booleans[aliasId];
    if (!target) break;
    if (hop === 0) directAliasId = aliasId;
    visited.add(aliasId);
    chain.push(target);
    cur = target;
  }

  const baseMode = firstMode(styles);
  const value = cur.values[mode] ?? cur.values[baseMode] ?? token.values[mode] ?? token.values[baseMode] ?? true;
  return { value, chain, directAliasId, primitive: cur };
}

export const booleanIn = (styles: DesignStyles, token: BooleanToken, mode: string): boolean =>
  resolveBooleanToken(styles, token, mode).value;

export function wouldCreateBooleanCycle(styles: DesignStyles, fromId: string, targetId: string, mode: string): boolean {
  const booleans = styles.booleans ?? {};
  if (!booleans[fromId] || !booleans[targetId] || fromId === targetId) return true;
  const visited = new Set<string>([fromId]);
  let curId: string | undefined = targetId;
  for (let hop = 0; hop < 32 && curId; hop++) {
    if (visited.has(curId)) return true;
    visited.add(curId);
    const cur = booleans[curId];
    if (!cur) break;
    curId = booleanAliasIn(styles, cur, mode);
  }
  return false;
}

/** The part of a text's settings that a text style decides. Alignment stays with the layer. */
export const lookOf = (n: DesignNode): TextLook => {
  const { fontFamily, fontWeight, fontSize, lineHeight, letterSpacing, italic } = n.textStyle!;
  return { fontFamily, fontWeight, fontSize, lineHeight, letterSpacing, italic };
};

/** What a text keeps of its own under this style. */
export const looseOf = (style: NamedTextStyle): LooseLook[] => style.loose ?? (style.look.letterSpacing === 0 ? ['letterSpacing'] : []);
/** What the style does decide. */
export const boundLook = (style: NamedTextStyle): Partial<TextLook> => {
  const loose = new Set<string>(looseOf(style));
  return Object.fromEntries(Object.entries(style.look).filter(([k]) => !loose.has(k))) as Partial<TextLook>;
};

/** Text styles change how big text is, so this runs before anything is measured. */
export function applyTextStyles(edit: Edit, ids: Iterable<string>): void {
  const all = edit.styles.texts !== edit.base.styles.texts;
  for (const id of all ? Object.keys(edit.nodes) : ids) {
    const n = edit.nodes[id];
    if (!n?.textStyleId) continue;
    const style = edit.styles.texts[n.textStyleId];
    if (!style) edit.patch(id, { textStyleId: undefined });
    else {
      const look = boundLook(style);
      if ((Object.keys(look) as (keyof TextLook)[]).some((k) => look[k] !== n.textStyle![k])) edit.patch(id, { textStyle: { ...n.textStyle!, ...look } });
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

export function addColor(edit: Edit, name: string, value: string, aliasOf?: string): string {
  const id = newId();
  const baseMode = firstMode(edit.styles);
  const validAlias = aliasOf && edit.styles.colors[aliasOf] ? aliasOf : undefined;
  const resolved = validAlias ? colorIn(edit.styles, edit.styles.colors[validAlias], baseMode) : value;
  set(edit, {
    colors: {
      ...edit.styles.colors,
      [id]: {
        id,
        name,
        order: next(edit.styles.colors),
        values: { [baseMode]: resolved },
        ...(validAlias ? { aliases: { [baseMode]: validAlias } } : {}),
      },
    },
  });
  return id;
}

export function patchColor(
  edit: Edit,
  id: string,
  change: { name?: string; mode?: string; value?: string; alias?: string | null },
): boolean {
  const color = edit.styles.colors[id];
  if (!color) return false;
  const mode = change.mode ?? firstMode(edit.styles);
  let values = color.values;
  let aliases = color.aliases ? { ...color.aliases } : undefined;

  if (change.alias !== undefined) {
    if (change.alias === null || change.alias === '') {
      // Unlink alias in this mode, preserving last resolved hex
      const resolved = colorIn(edit.styles, color, mode);
      values = { ...values, [mode]: resolved };
      if (aliases) {
        delete aliases[mode];
        if (!Object.keys(aliases).length) aliases = undefined;
      }
    } else {
      if (wouldCreateColorCycle(edit.styles, id, change.alias, mode)) return false;
      const target = edit.styles.colors[change.alias];
      const resolved = colorIn(edit.styles, target, mode);
      values = { ...values, [mode]: resolved };
      aliases = { ...(aliases ?? {}), [mode]: change.alias };
    }
  } else if (change.mode && change.value) {
    values = { ...values, [change.mode]: change.value };
    if (aliases?.[change.mode]) {
      delete aliases[change.mode];
      if (!Object.keys(aliases).length) aliases = undefined;
    }
  }

  const nextColor: ColorStyle = {
    id: color.id,
    name: change.name ?? color.name,
    order: color.order,
    values,
    ...(aliases ? { aliases } : {}),
  };
  set(edit, { colors: { ...edit.styles.colors, [id]: nextColor } });
  return true;
}

/** Removes a color token. Layers and dependent aliases keep the resolved color they had. */
export function removeColor(edit: Edit, id: string): void {
  const modes = Object.keys(edit.styles.modes);
  const nextColors: Record<string, ColorStyle> = {};
  for (const c of Object.values(edit.styles.colors)) {
    if (c.id === id) continue;
    if (!c.aliases || !Object.values(c.aliases).includes(id)) {
      nextColors[c.id] = c;
      continue;
    }
    const values = { ...c.values };
    const aliases = { ...c.aliases };
    for (const m of modes) {
      if (aliases[m] === id) {
        values[m] = colorIn(edit.styles, c, m);
        delete aliases[m];
      }
    }
    nextColors[c.id] = {
      id: c.id,
      name: c.name,
      order: c.order,
      values,
      ...(Object.keys(aliases).length ? { aliases } : {}),
    };
  }
  set(edit, { colors: nextColors });
}

/** New modes start out looking like the first one (preserving aliases too). */
export function addMode(edit: Edit, name: string): string {
  const id = newId();
  const from = firstMode(edit.styles);
  const colors = Object.fromEntries(
    Object.values(edit.styles.colors).map((c) => {
      const fromAlias = c.aliases?.[from];
      return [
        c.id,
        {
          ...c,
          values: { ...c.values, [id]: colorIn(edit.styles, c, from) },
          ...(fromAlias ? { aliases: { ...c.aliases, [id]: fromAlias } } : {}),
        },
      ];
    }),
  );
  const booleans = Object.fromEntries(
    Object.values(edit.styles.booleans ?? {}).map((b) => {
      const fromAlias = b.aliases?.[from];
      return [
        b.id,
        {
          ...b,
          values: { ...b.values, [id]: booleanIn(edit.styles, b, from) },
          ...(fromAlias ? { aliases: { ...b.aliases, [id]: fromAlias } } : {}),
        },
      ];
    }),
  );
  set(edit, { modes: { ...edit.styles.modes, [id]: { id, name, order: next(edit.styles.modes) } }, colors, booleans });
  return id;
}

export const renameMode = (edit: Edit, id: string, name: string): void =>
  set(edit, { modes: { ...edit.styles.modes, [id]: { ...edit.styles.modes[id], name } } });

/** The last mode can't be removed. */
export function removeMode(edit: Edit, id: string): void {
  if (Object.keys(edit.styles.modes).length < 2) return;
  const modes = without(edit.styles.modes, id);
  const heir = sorted(modes)[0].id;
  const colors = Object.fromEntries(
    Object.values(edit.styles.colors).map((c) => {
      const nextAliases = c.aliases ? without(c.aliases, id) : undefined;
      return [
        c.id,
        {
          id: c.id,
          name: c.name,
          order: c.order,
          values: { [heir]: colorIn(edit.styles, c, heir), ...without(c.values, id) },
          ...(nextAliases && Object.keys(nextAliases).length ? { aliases: nextAliases } : {}),
        },
      ];
    }),
  );
  const booleans = Object.fromEntries(
    Object.values(edit.styles.booleans ?? {}).map((b) => {
      const nextAliases = b.aliases ? without(b.aliases, id) : undefined;
      return [
        b.id,
        {
          id: b.id,
          name: b.name,
          order: b.order,
          values: { [heir]: booleanIn(edit.styles, b, heir), ...without(b.values, id) },
          ...(nextAliases && Object.keys(nextAliases).length ? { aliases: nextAliases } : {}),
        },
      ];
    }),
  );
  set(edit, { modes, colors, booleans });
}

export function addTextStyle(edit: Edit, name: string, look: TextLook, loose?: LooseLook[]): string {
  const id = newId();
  set(edit, { texts: { ...edit.styles.texts, [id]: { id, name, order: next(edit.styles.texts), look, ...(loose ? { loose } : {}) } } });
  return id;
}

export function patchTextStyle(edit: Edit, id: string, change: { name?: string; look?: TextLook; loose?: LooseLook[] }): void {
  const style = edit.styles.texts[id];
  if (style) set(edit, { texts: { ...edit.styles.texts, [id]: { ...style, ...change } } });
}

/** Resolves spacing, radius, shadow, and boolean visibility token bindings before layout settles. */
export function applyTokens(edit: Edit, ids: Iterable<string>): void {
  const numbers = edit.styles.numbers ?? {};
  const shadows = edit.styles.shadows ?? {};
  const booleans = edit.styles.booleans ?? {};
  const stylesChanged =
    edit.styles.numbers !== edit.base.styles.numbers
    || edit.styles.shadows !== edit.base.styles.shadows
    || edit.styles.booleans !== edit.base.styles.booleans
    || edit.styles.modes !== edit.base.styles.modes;

  const check = new Set<string>();
  if (stylesChanged) {
    Object.keys(edit.nodes).forEach((id) => check.add(id));
  } else {
    for (const id of ids) {
      const n = edit.nodes[id];
      if (!n) continue;
      check.add(id);
      const before = edit.base.nodes[id];
      if (hasChildren(n) && (!before || before.mode !== n.mode || before.parentId !== n.parentId)) {
        edit.descendants(id).forEach((d) => check.add(d.id));
      }
    }
  }

  for (const id of check) {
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
        const v = resolveNumberToken(edit.styles, tok).value;
        if (n.radius.some((r) => r !== v)) patch.radius = [v, v, v, v];
      }
    }

    if (refs.gap) {
      const tok = numbers[refs.gap];
      if (!n.layout || !tok || tok.group !== 'spacing') {
        delete nextRefs.gap;
        refsChanged = true;
      } else {
        const v = resolveNumberToken(edit.styles, tok).value;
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
            const v = resolveNumberToken(edit.styles, tok).value;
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
        const cloned = resolveShadowToken(edit.styles, tok).effects.map((e) => ({ ...e }));
        if (JSON.stringify(n.effects) !== JSON.stringify(cloned)) patch.effects = cloned;
      }
    }

    if (refs.visible) {
      const tok = booleans[refs.visible];
      if (!tok) {
        delete nextRefs.visible;
        refsChanged = true;
      } else {
        const mode = modeOf(edit.nodes, edit.styles, id);
        const vis = booleanIn(edit.styles, tok, mode);
        if (n.visible !== vis) patch.visible = vis;
      }
    }

    if (refsChanged) {
      const hasAny = Boolean(nextRefs.radius || nextRefs.gap || nextRefs.shadow || nextRefs.visible || nextRefs.padding?.some(Boolean));
      patch.tokenRefs = hasAny ? nextRefs : undefined;
    }
    if (Object.keys(patch).length) edit.patch(id, patch);
  }
}

export const removeTextStyle = (edit: Edit, id: string): void => set(edit, { texts: without(edit.styles.texts, id) });

export function addNumberToken(edit: Edit, name: string, group: NumberTokenGroup, value: number, aliasOf?: string): string {
  const id = newId();
  const numbers = edit.styles.numbers ?? {};
  const target = aliasOf ? numbers[aliasOf] : undefined;
  const validAlias = target && target.group === group ? aliasOf : undefined;
  const resolvedVal = validAlias ? resolveNumberToken(edit.styles, target!).value : Math.max(0, value);
  set(edit, {
    numbers: {
      ...numbers,
      [id]: {
        id,
        name: name.trim() || (group === 'radius' ? 'Radius' : 'Space'),
        group,
        order: next(numbers),
        value: resolvedVal,
        ...(validAlias ? { aliasOf: validAlias } : {}),
      },
    },
  });
  return id;
}

export function patchNumberToken(
  edit: Edit,
  id: string,
  change: { name?: string; value?: number; aliasOf?: string | null },
): boolean {
  const numbers = edit.styles.numbers ?? {};
  const tok = numbers[id];
  if (!tok) return false;
  let value = tok.value;
  let aliasOf = tok.aliasOf;

  if (change.aliasOf !== undefined) {
    if (change.aliasOf === null || change.aliasOf === '') {
      value = resolveNumberToken(edit.styles, tok).value;
      aliasOf = undefined;
    } else {
      if (wouldCreateNumberCycle(edit.styles, id, change.aliasOf)) return false;
      value = resolveNumberToken(edit.styles, numbers[change.aliasOf]).value;
      aliasOf = change.aliasOf;
    }
  } else if (change.value !== undefined) {
    value = Math.max(0, change.value);
    aliasOf = undefined;
  }

  const nextTok: NumberToken = {
    id: tok.id,
    name: change.name !== undefined ? (change.name.trim() || tok.name) : tok.name,
    group: tok.group,
    order: tok.order,
    value,
    ...(aliasOf ? { aliasOf } : {}),
  };
  set(edit, { numbers: { ...numbers, [id]: nextTok } });
  return true;
}

export function removeNumberToken(edit: Edit, id: string): void {
  const numbers = edit.styles.numbers ?? {};
  const nextNumbers: Record<string, NumberToken> = {};
  for (const t of Object.values(numbers)) {
    if (t.id === id) continue;
    if (t.aliasOf === id) {
      nextNumbers[t.id] = { id: t.id, name: t.name, group: t.group, order: t.order, value: resolveNumberToken(edit.styles, t).value };
    } else {
      nextNumbers[t.id] = t;
    }
  }
  set(edit, { numbers: nextNumbers });
}

export function addShadowToken(edit: Edit, name: string, effects: Effect[], aliasOf?: string): string {
  const id = newId();
  const shadows = edit.styles.shadows ?? {};
  const validAlias = aliasOf && shadows[aliasOf] ? aliasOf : undefined;
  const clean = (validAlias ? resolveShadowToken(edit.styles, shadows[validAlias]).effects : effects)
    .map((e) => ({ ...e, id: e.id || newId() }));
  set(edit, {
    shadows: {
      ...shadows,
      [id]: {
        id,
        name: name.trim() || 'Shadow',
        order: next(shadows),
        effects: clean,
        ...(validAlias ? { aliasOf: validAlias } : {}),
      },
    },
  });
  return id;
}

export function patchShadowToken(
  edit: Edit,
  id: string,
  change: { name?: string; effects?: Effect[]; aliasOf?: string | null },
): boolean {
  const shadows = edit.styles.shadows ?? {};
  const tok = shadows[id];
  if (!tok) return false;
  let effects = tok.effects;
  let aliasOf = tok.aliasOf;

  if (change.aliasOf !== undefined) {
    if (change.aliasOf === null || change.aliasOf === '') {
      effects = resolveShadowToken(edit.styles, tok).effects.map((e) => ({ ...e }));
      aliasOf = undefined;
    } else {
      if (wouldCreateShadowCycle(edit.styles, id, change.aliasOf)) return false;
      effects = resolveShadowToken(edit.styles, shadows[change.aliasOf]).effects.map((e) => ({ ...e }));
      aliasOf = change.aliasOf;
    }
  } else if (change.effects) {
    effects = change.effects.map((e) => ({ ...e }));
    aliasOf = undefined;
  }

  const nextTok: ShadowToken = {
    id: tok.id,
    name: change.name !== undefined ? (change.name.trim() || tok.name) : tok.name,
    order: tok.order,
    effects,
    ...(aliasOf ? { aliasOf } : {}),
  };
  set(edit, { shadows: { ...shadows, [id]: nextTok } });
  return true;
}

export function removeShadowToken(edit: Edit, id: string): void {
  const shadows = edit.styles.shadows ?? {};
  const nextShadows: Record<string, ShadowToken> = {};
  for (const t of Object.values(shadows)) {
    if (t.id === id) continue;
    if (t.aliasOf === id) {
      nextShadows[t.id] = {
        id: t.id,
        name: t.name,
        order: t.order,
        effects: resolveShadowToken(edit.styles, t).effects.map((e) => ({ ...e })),
      };
    } else {
      nextShadows[t.id] = t;
    }
  }
  set(edit, { shadows: nextShadows });
}

export function addBooleanToken(edit: Edit, name: string, value = true, aliasOf?: string): string {
  const id = newId();
  const booleans = edit.styles.booleans ?? {};
  const baseMode = firstMode(edit.styles);
  const validAlias = aliasOf && booleans[aliasOf] ? aliasOf : undefined;
  const resolved = validAlias ? booleanIn(edit.styles, booleans[validAlias], baseMode) : value;
  set(edit, {
    booleans: {
      ...booleans,
      [id]: {
        id,
        name: name.trim() || 'Visible',
        order: next(booleans),
        values: { [baseMode]: resolved },
        ...(validAlias ? { aliases: { [baseMode]: validAlias } } : {}),
      },
    },
  });
  return id;
}

export function patchBooleanToken(
  edit: Edit,
  id: string,
  change: { name?: string; mode?: string; value?: boolean; alias?: string | null },
): boolean {
  const booleans = edit.styles.booleans ?? {};
  const tok = booleans[id];
  if (!tok) return false;
  const mode = change.mode ?? firstMode(edit.styles);
  let values = tok.values;
  let aliases = tok.aliases ? { ...tok.aliases } : undefined;

  if (change.alias !== undefined) {
    if (change.alias === null || change.alias === '') {
      values = { ...values, [mode]: booleanIn(edit.styles, tok, mode) };
      if (aliases) {
        delete aliases[mode];
        if (!Object.keys(aliases).length) aliases = undefined;
      }
    } else {
      if (wouldCreateBooleanCycle(edit.styles, id, change.alias, mode)) return false;
      values = { ...values, [mode]: booleanIn(edit.styles, booleans[change.alias], mode) };
      aliases = { ...(aliases ?? {}), [mode]: change.alias };
    }
  } else if (change.value !== undefined) {
    values = { ...values, [mode]: Boolean(change.value) };
    if (aliases?.[mode]) {
      delete aliases[mode];
      if (!Object.keys(aliases).length) aliases = undefined;
    }
  }

  const nextTok: BooleanToken = {
    id: tok.id,
    name: change.name !== undefined ? (change.name.trim() || tok.name) : tok.name,
    order: tok.order,
    values,
    ...(aliases ? { aliases } : {}),
  };
  set(edit, { booleans: { ...booleans, [id]: nextTok } });
  return true;
}

export function removeBooleanToken(edit: Edit, id: string): void {
  const booleans = edit.styles.booleans ?? {};
  const modes = Object.keys(edit.styles.modes);
  const nextBooleans: Record<string, BooleanToken> = {};
  for (const b of Object.values(booleans)) {
    if (b.id === id) continue;
    if (!b.aliases || !Object.values(b.aliases).includes(id)) {
      nextBooleans[b.id] = b;
      continue;
    }
    const values = { ...b.values };
    const aliases = { ...b.aliases };
    for (const m of modes) {
      if (aliases[m] === id) {
        values[m] = booleanIn(edit.styles, b, m);
        delete aliases[m];
      }
    }
    nextBooleans[b.id] = {
      id: b.id,
      name: b.name,
      order: b.order,
      values,
      ...(Object.keys(aliases).length ? { aliases } : {}),
    };
  }
  set(edit, { booleans: nextBooleans });
}

/** Merges a Space Design System token snapshot into this file in one undoable Edit step. */
export function syncSpaceTokens(edit: Edit, spaceStyles: DesignStyles, revision?: number): void {
  const modes = { ...edit.styles.modes, ...spaceStyles.modes };
  const colors = { ...edit.styles.colors, ...spaceStyles.colors };
  const texts = { ...edit.styles.texts, ...spaceStyles.texts };
  const numbers = { ...(edit.styles.numbers ?? {}), ...(spaceStyles.numbers ?? {}) };
  const shadows = { ...(edit.styles.shadows ?? {}), ...(spaceStyles.shadows ?? {}) };
  const booleans = { ...(edit.styles.booleans ?? {}), ...(spaceStyles.booleans ?? {}) };
  edit.styles = { modes, colors, texts, numbers, shadows, booleans };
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

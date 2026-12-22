import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../actions';
import type { GlyphShape } from '../engine/glyphs';
import { looksIn, styleWith } from '../model/richText';
import { isCharacterVariant, mergeOpenType, ON_BY_DEFAULT, TYPE_FEATURES, type FontTypographyInfo } from '../model/typography';
import type { DesignNode, OpenTypeFeatures, TextStyle } from '../model/types';
import type { Say, StringKey } from '../strings';
import { SelectField } from './controls';
import { applyLook } from './TextBox';

const NAMES: Record<(typeof TYPE_FEATURES)[number], StringKey> = {
  swsh: 'ftSwsh', cswh: 'ftCswh', salt: 'ftSalt', calt: 'ftCalt', titl: 'ftTitl', ornm: 'ftOrnm', dlig: 'ftDlig', hist: 'ftHist', init: 'ftInit', fina: 'ftFina',
};

interface Props { actions: Actions; node: DesignNode; picked: { start: number; end: number } | null; say: Say }

/** What the font can do besides its plain letters, for the whole layer or for the letters that are selected. */
export function TypeFeatures({ actions, node, picked, say }: Props) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<FontTypographyInfo | null>(null);
  const style = node.textStyle!;
  const here = picked ? styleWith(style, looksIn(node, picked.start, picked.end)[0]) : style;
  const { fontFamily, italic, fontWeight } = here;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    import('../engine/glyphs')
      .then((m) => m.inspectFontTypography(fontFamily, italic, fontWeight))
      .then((res) => { if (alive) setInfo(res); })
      .catch(() => { if (alive) setInfo({ features: [], stylisticSets: [], axes: [] }); });
    return () => { alive = false; };
  }, [open, fontFamily, italic, fontWeight]);

  const ot = here.openType ?? {};
  const set = (change: OpenTypeFeatures) => {
    if (picked) { applyLook(actions.editor, node.id, { openType: change }); return; }
    actions.patch((n) => {
      const next = mergeOpenType(n.textStyle!.openType, change);
      return {
        textStyle: { ...n.textStyle!, openType: Object.keys(next).length ? next : undefined },
        // Letters with their own features get this one too, or they would be left behind.
        ...(n.runs?.some((r) => r.look.openType) ? { runs: n.runs.map((r) => (r.look.openType ? { ...r, look: { ...r.look, openType: mergeOpenType(r.look.openType, change) } } : r)) } : {}),
      };
    });
  };
  const tag = (name: string, value: number | undefined) => set({ tags: { [name]: value } as Record<string, number> });
  const axes = style.fontAxes ?? {};
  const setAxis = (name: string, value: number) => actions.patch({
    textStyle: { ...style, ...(name === 'wght' ? { fontWeight: Math.round(value) } : {}), fontAxes: { ...axes, [name]: value } },
  }, `axis:${name}`);

  const has = (name: string) => !!info?.features.includes(name);
  const check = (label: string, checked: boolean, onChange: (on: boolean) => void) => (
    <label key={label} className="de-check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>
  );
  const variants = info?.features.filter(isCharacterVariant) ?? [];
  const offered = TYPE_FEATURES.filter(has);
  return (
    <div className="de-type">
      <button type="button" className="btn btn--secondary btn--sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{say('advancedType')} {open ? '▾' : '▸'}</button>
      {open && (
        <>
          <GlyphPanel actions={actions} node={node} picked={picked} style={here} say={say} />
          <div className="de-features">
            {check(say('otLigatures'), ot.ligatures !== false, (on) => set({ ligatures: on ? undefined : false }))}
            {check(say('otTabularNums'), !!ot.tabularNums, (on) => set({ tabularNums: on || undefined }))}
            {check(say('otOldstyleNums'), !!ot.oldstyleNums, (on) => set({ oldstyleNums: on || undefined }))}
            {check(say('otSmallCaps'), !!ot.smallCaps, (on) => set({ smallCaps: on || undefined }))}
            {offered.filter((t) => !((info?.choices?.[t] ?? 1) > 1)).map((t) => {
              const on = ON_BY_DEFAULT.has(t) ? ot.tags?.[t] !== 0 : (ot.tags?.[t] ?? 0) > 0;
              return check(say(NAMES[t]), on, (next) => tag(t, ON_BY_DEFAULT.has(t) ? (next ? undefined : 0) : next ? 1 : undefined));
            })}
          </div>
          {offered.filter((t) => (info?.choices?.[t] ?? 1) > 1).map((t) => (
            <SelectField key={t} label={say(NAMES[t])} value={String(ot.tags?.[t] ?? 0)} onChange={(v) => tag(t, Number(v) || undefined)}
              options={[{ value: '0', label: `${say(NAMES[t])}: ${say('ftOff')}` }, ...Array.from({ length: info!.choices![t] }, (_, i) => ({ value: String(i + 1), label: `${say(NAMES[t])} ${i + 1}` }))]} />
          ))}
          {ot.smallCaps && info && !has('smcp') && <p className="de-hint">{say('smallCapsMade')}</p>}
          {info && info.stylisticSets.length > 0 && (
            <>
              <span className="de-hint">{say('ftSets')}</span>
              <div className="de-features">
                {info.stylisticSets.map((n) => {
                  const name = `ss${String(n).padStart(2, '0')}`;
                  const old = ot.stylisticSet === n;
                  return check(name, old || (ot.tags?.[name] ?? 0) > 0, (on) => set({ ...(old ? { stylisticSet: undefined } : {}), tags: { [name]: on ? 1 : undefined } as Record<string, number> }));
                })}
              </div>
            </>
          )}
          {variants.length > 0 && (
            <>
              <span className="de-hint">{say('ftVariants')}</span>
              <div className="de-features">{variants.map((name) => check(name, (ot.tags?.[name] ?? 0) > 0, (on) => tag(name, on ? 1 : undefined)))}</div>
            </>
          )}
          {info && !offered.length && !info.stylisticSets.length && !variants.length && <p className="de-hint">{say('ftFullFonts')}</p>}
          {!picked && info && info.axes.length > 0 && (
            <>
              <div className="de-with-button">
                <span className="de-hint">{say('variableAxes')}</span>
                {Object.keys(axes).length > 0 && <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.patch({ textStyle: { ...style, fontAxes: undefined } })}>{say('resetAxes')}</button>}
              </div>
              {info.axes.map((ax) => {
                const now = axes[ax.tag] ?? (ax.tag === 'wght' ? style.fontWeight : ax.default);
                return (
                  <label key={ax.tag} className="de-range">
                    <span>{ax.name} ({Math.round(now * 10) / 10})</span>
                    <input type="range" min={ax.min} max={ax.max} step={ax.max - ax.min <= 20 ? 0.5 : 1} value={Math.max(ax.min, Math.min(ax.max, now))} onChange={(e) => setAxis(ax.tag, Number(e.target.value))} />
                  </label>
                );
              })}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** All shapes of the one letter that is selected in the text. */
function GlyphPanel({ actions, node, picked, style, say }: Props & { style: TextStyle }) {
  const text = node.text ?? '';
  // A text of a single letter counts as selected.
  const range = picked ?? ([...text].length === 1 ? { start: 0, end: text.length } : null);
  const char = range ? text.slice(range.start, range.end) : '';
  const single = [...char].length === 1 && !!char.trim();
  const [shapes, setShapes] = useState<{ char: string; list: GlyphShape[] } | null>(null);
  useEffect(() => {
    if (!single) return;
    let alive = true;
    import('../engine/glyphs').then((m) => m.glyphShapes(style, char.codePointAt(0)!))
      .then((list) => { if (alive) setShapes({ char, list }); }).catch(() => { if (alive) setShapes({ char, list: [] }); });
    return () => { alive = false; };
  }, [single, char, style.fontFamily, style.italic, style.fontWeight]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = shapes?.char === char ? shapes.list : null;
  // One frame for all of them, so their sizes can be compared.
  const frame = useMemo(() => {
    if (!list?.length) return '0 0 1 1';
    const [x1, y1, x2, y2] = list.reduce(([a, b, c, d], { box: [x, y, w, h] }) => [Math.min(a, x), Math.min(b, y), Math.max(c, x + w), Math.max(d, y + h)], [Infinity, Infinity, -Infinity, -Infinity]);
    return `${x1} ${-y2} ${x2 - x1 || 1} ${y2 - y1 || 1}`;
  }, [list]);
  if (!single) return <p className="de-hint">{say('glyphsPick')}</p>;
  if (!list) return null;
  if (list.length < 2) return <p className="de-hint">{say('glyphsNone', { char })}</p>;
  const tags = style.openType?.tags ?? {};
  const active = list.find((g) => g.tag && tags[g.tag] === g.value);
  const use = (g: GlyphShape) => {
    // Only one of these shapes can be the letter, so the others are switched off.
    const change = Object.fromEntries([...new Set(list.map((o) => o.tag).filter(Boolean))].map((t) => [t, t === g.tag ? g.value : undefined])) as Record<string, number>;
    if (picked) applyLook(actions.editor, node.id, { openType: { tags: change } });
    else actions.patch((n) => { const next = mergeOpenType(n.textStyle!.openType, { tags: change }); return { textStyle: { ...n.textStyle!, openType: Object.keys(next).length ? next : undefined } }; });
  };
  return (
    <>
      <span className="de-hint">{say('glyphsFor', { char })}</span>
      <ul className="de-glyphs">
        {list.map((g) => {
          const name = g.tag ? `${g.tag}${g.value > 1 ? ` ${g.value}` : ''}` : say('glyphOriginal');
          return (
            <li key={`${g.tag}${g.value}`}>
              <button type="button" aria-label={say('glyphUse', { name })} aria-pressed={g.tag ? active === g : !active} onClick={() => use(g)}>
                <svg viewBox={frame} aria-hidden="true"><path d={g.path} transform="scale(1 -1)" fill="currentColor" /></svg>
                <small>{name}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

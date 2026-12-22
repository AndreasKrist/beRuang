import { useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import type { Actions } from '../actions';
import { PALETTES } from '../model/colorPresets';
import { PALETTE_KINDS, paletteFrom, type PaletteKind } from '../model/palette';
import { importPaletteColors } from '../model/styles';
import { useSay, type StringKey } from '../strings';
import { Popover } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';

const NAMES: Record<PaletteKind, StringKey> = { shades: 'palShades', brand: 'palBrand', near: 'palNear', opposite: 'palOpposite', three: 'palThree' };

export const Strip = ({ colors }: { colors: string[] }) => <span className="de-strip" aria-hidden="true">{colors.map((c, i) => <i key={i} style={{ background: c }} />)}</span>;

/** Palettes to start from, and ones made from a single color. */
export default function ColorIdeas({ actions, onNotice }: { actions: Actions; onNotice: (text: string) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const used = useUsedColors(actions.editor);
  const [color, setColor] = useState('#2653F5');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const add = (colors: string[], name: string) => {
    let count = 0;
    actions.editor.edit((e) => { count = importPaletteColors(e, colors, name).length; });
    onNotice(count ? say('paletteImported', { count }) : say('paletteNoNew'));
  };
  return (
    <div className="de-ideas">
      <h4>{say('palFromOne')}</h4>
      <div className="de-paint-row">
        <button type="button" className="de-chip" aria-label={say('palPick')} aria-expanded={!!anchor} style={{ background: color }} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} />
        <span className="de-hint">{say('palHint')}</span>
      </div>
      {anchor && <Popover anchor={anchor} label={say('palPick')} onClose={() => setAnchor(null)}><ColorArea color={color} opacity={1} used={used} solidOnly onChange={setColor} /></Popover>}
      <ul>
        {PALETTE_KINDS.map((k) => { const colors = paletteFrom(color, k); return <li key={k}><button type="button" onClick={() => add(colors, say(NAMES[k]))}><Strip colors={colors} /><span>{say(NAMES[k])}</span></button></li>; })}
      </ul>
      <h4>{say('palReady')}</h4>
      <ul>
        {PALETTES.map((p) => { const name = lang === 'id' ? p.idn : p.en; return <li key={p.en}><button type="button" onClick={() => add(p.colors, name)}><Strip colors={p.colors} /><span>{name}</span></button></li>; })}
      </ul>
    </div>
  );
}

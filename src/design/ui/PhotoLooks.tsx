import { useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import { NO_ADJUST, tidyAdjust } from '../model/adjust';
import { COLOR_MAPS, PHOTO_PRESETS, presetAdjust } from '../model/photoPresets';
import type { ImageAdjustments } from '../model/types';
import { useSay } from '../strings';
import { ColorArea } from './PaintEditor';

const pictures = import.meta.glob<string>('../assets/filters/*.webp', { query: '?url', import: 'default', eager: true });

interface Props { adjust?: ImageAdjustments; used: string[]; onChange: (adjust: ImageAdjustments | undefined) => void }

/** Ready-made filters, and brightness replaced by colors. */
export default function PhotoLooks({ adjust, used, onChange }: Props) {
  const say = useSay();
  const [lang] = useLanguage();
  const [editing, setEditing] = useState<number | null>(null);
  // A look sets the sliders. What was done by hand next to them stays.
  const { map, levels, curves, halftone, bokeh, ...sliders } = adjust ?? NO_ADJUST;
  const rest = { levels, curves, halftone, bokeh };
  const now = JSON.stringify(tidyAdjust(sliders));
  const setMap = (next: ImageAdjustments['map']) => onChange(tidyAdjust({ ...sliders, ...rest, map: next }));
  const setColors = (colors: string[]) => setMap({ colors, amount: map?.amount ?? 1 });
  return (
    <>
      <details className="de-fold" open>
        <summary>{say('photoPresets')}</summary>
        <ul className="de-looks">
          {PHOTO_PRESETS.map((p) => {
            const look = tidyAdjust(presetAdjust(p));
            return (
              <li key={p.id}>
                <button type="button" aria-pressed={JSON.stringify(look) === now} onClick={() => onChange(tidyAdjust({ ...presetAdjust(p), ...rest, map }))}>
                  <img src={pictures[`../assets/filters/${p.id}.webp`]} alt="" draggable={false} /><span>{lang === 'id' ? p.idn : p.en}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </details>
      <details className="de-fold" open={!!map || undefined}>
        <summary>{say('colorMap')}</summary>
        <ul className="de-maps">
          <li><button type="button" aria-label={say('colorMapOff')} title={say('colorMapOff')} aria-pressed={!map} className="is-off" onClick={() => { setEditing(null); setMap(undefined); }} /></li>
          {COLOR_MAPS.map((colors) => (
            <li key={colors.join()}><button type="button" aria-label={colors.join(' – ')} aria-pressed={map?.colors.join() === colors.join()} style={{ background: `linear-gradient(135deg, ${colors.join(', ')})` }} onClick={() => setColors(colors)} /></li>
          ))}
        </ul>
        {map && (
          <>
            <div className="de-paint-row">
              {map.colors.map((c, i) => <button key={i} type="button" className="de-chip" aria-label={say('colorMapColor', { n: i + 1 })} aria-expanded={editing === i} style={{ background: c }} onClick={() => setEditing(editing === i ? null : i)} />)}
              <button type="button" className="de-link" onClick={() => { setEditing(null); setColors(map.colors.length > 2 ? [map.colors[0], map.colors.at(-1)!] : [map.colors[0], '#EC3D96', map.colors[1]]); }}>{say(map.colors.length > 2 ? 'colorMapLess' : 'colorMapAdd')}</button>
            </div>
            {editing !== null && map.colors[editing] && <ColorArea color={map.colors[editing]} opacity={1} used={used} solidOnly onChange={(c) => setColors(map.colors.map((o, i) => (i === editing ? c : o)))} />}
            <label className="de-range"><span>{say('colorMapAmount')}</span><input type="range" min={0.05} max={1} step={0.05} value={map.amount} onChange={(e) => setMap({ ...map, amount: Number(e.target.value) })} /></label>
          </>
        )}
      </details>
    </>
  );
}

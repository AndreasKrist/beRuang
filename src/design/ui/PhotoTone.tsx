import { useId, useMemo, useRef, useState } from 'react';
import type { Editor } from '../editorStore';
import { NO_ADJUST, tidyAdjust } from '../model/adjust';
import { autoLevels, CHANNELS, curveAt, FLAT_CURVE, NO_LEVELS } from '../model/tone';
import type { Bokeh, Halftone, ImageAdjustments, Point, ToneChannel, ToneLevels } from '../model/types';
import { useSay, type StringKey } from '../strings';
import { ColorArea } from './PaintEditor';

interface Props { editor: Editor; imageId: string; adjust?: ImageAdjustments; used: string[]; onChange: (adjust: ImageAdjustments | undefined) => void }

const CHANNEL_NAMES: Record<ToneChannel, StringKey> = { rgb: 'toneAll', r: 'toneRed', g: 'toneGreen', b: 'toneBlue' };
const CHANNEL_COLORS: Record<ToneChannel, string> = { rgb: 'var(--color-ink)', r: '#D9361E', g: '#0B8A5A', b: '#2653F5' };

function Channels({ value, changed, onPick }: { value: ToneChannel; changed: (c: ToneChannel) => boolean; onPick: (c: ToneChannel) => void }) {
  const say = useSay();
  return (
    <div className="de-pills" role="group" aria-label={say('toneChannel')}>
      {CHANNELS.map((c) => <button key={c} type="button" aria-pressed={value === c} onClick={() => onPick(c)}>{say(CHANNEL_NAMES[c])}{changed(c) ? ' •' : ''}</button>)}
    </div>
  );
}

const S = 200;
/** How often every brightness occurs, as a shape. */
function histogramPath(list: number[] | undefined): string {
  if (!list) return '';
  // The very ends are often far taller than the rest.
  const top = Math.max(1, ...list.slice(2, -2));
  return `M0 ${S}${list.map((v, i) => `L${((i / 255) * S).toFixed(1)} ${(S - Math.min(1, Math.sqrt(v / top)) * S * 0.94).toFixed(1)}`).join('')}L${S} ${S}Z`;
}

const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const round = (v: number): number => Math.round(v * 255) / 255;

/** A curve with points to drag. Click to add one, double-click or Delete takes it away, arrow keys move it. */
function CurveEditor({ points, histogram, color, onChange }: { points: Point[]; histogram: string; color: string; onChange: (points: Point[]) => void }) {
  const say = useSay();
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const hint = useId();
  const line = useMemo(() => { const f = curveAt(points); return Array.from({ length: 65 }, (_, i) => `${i ? 'L' : 'M'}${((i / 64) * S).toFixed(1)} ${(S - f(i / 64) * S).toFixed(1)}`).join(''); }, [points]);
  const at = (e: { clientX: number; clientY: number }): Point => { const r = svg.current!.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width), y: clamp(1 - (e.clientY - r.top) / r.height) }; };
  /** The ends stay on their side; the others stay between their neighbours. */
  const move = (i: number, to: Point) => {
    const lo = i ? points[i - 1].x + 0.02 : 0;
    const hi = i < points.length - 1 ? points[i + 1].x - 0.02 : 1;
    onChange(points.map((p, k) => (k === i ? { x: round(Math.min(hi, Math.max(lo, to.x))), y: round(clamp(to.y)) } : p)));
  };
  const drop = (i: number) => { if (i > 0 && i < points.length - 1) onChange(points.filter((_, k) => k !== i)); };
  const keys = (e: React.KeyboardEvent, i: number) => {
    const step = e.shiftKey ? 10 / 255 : 1 / 255;
    const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, number[]>)[e.key];
    if (by) { e.preventDefault(); move(i, { x: points[i].x + by[0], y: points[i].y + by[1] }); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); drop(i); }
  };
  return (
    <>
      <svg ref={svg} className="de-curve" viewBox={`0 0 ${S} ${S}`} role="group" aria-label={say('curves')} aria-describedby={hint}
        onPointerDown={(e) => {
          if (e.button) return;
          const p = at(e);
          let i = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.07);
          if (i < 0) {
            if (points.length >= 14) return;
            i = points.findIndex((q) => q.x > p.x);
            if (i <= 0) i = i === 0 ? 1 : points.length - 1;
            const next = [...points.slice(0, i), { x: round(p.x), y: round(p.y) }, ...points.slice(i)];
            onChange(next);
          }
          drag.current = i;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => { if (drag.current !== null) move(drag.current, at(e)); }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <path d={histogram} className="de-curve__histogram" />
        <path d={[1, 2, 3].map((k) => `M${(S * k) / 4} 0V${S}M0 ${(S * k) / 4}H${S}`).join('')} className="de-curve__grid" />
        <path d={`M0 ${S}L${S} 0`} className="de-curve__grid" />
        <path d={line} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => (
          <circle key={i} cx={p.x * S} cy={S - p.y * S} r="6" tabIndex={0} role="button" aria-label={say('curvePoint', { x: Math.round(p.x * 255), y: Math.round(p.y * 255) })} onKeyDown={(e) => keys(e, i)} onDoubleClick={() => drop(i)} />
        ))}
      </svg>
      <p className="de-hint" id={hint}>{say('curvesHint')}</p>
    </>
  );
}

const HALFTONES: [Halftone['kind'], StringKey][] = [['dots', 'halftoneDots'], ['lines', 'halftoneLines'], ['color', 'halftoneColor']];
const NEW_HALFTONE: Halftone = { kind: 'dots', size: 10, angle: 45, ink: '#16161A', paper: '#FFFFFF' };
const NEW_BOKEH: Bokeh = { radius: 16, lights: 0.5, focus: 0 };

/** Levels and curves over a picture of its brightness, printed dots, and a blur like a camera's. */
export default function PhotoTone({ editor, imageId, adjust, used, onChange }: Props) {
  const say = useSay();
  const [channel, setChannel] = useState<ToneChannel>('rgb');
  const [picking, setPicking] = useState<'ink' | 'paper' | null>(null);
  const a = adjust ?? NO_ADJUST;
  const set = (change: Partial<ImageAdjustments>) => onChange(tidyAdjust({ ...a, ...change }));
  const seen = useMemo(() => editor.histogram?.(imageId) ?? null, [editor, imageId]);
  const shape = useMemo(() => histogramPath(seen?.[channel]), [seen, channel]);
  const level = a.levels?.[channel] ?? NO_LEVELS;
  const setLevel = (change: Partial<ToneLevels>) => set({ levels: { ...a.levels, [channel]: { ...level, ...change } } });
  const { halftone, bokeh } = a;
  const row = (key: string, label: string, min: number, max: number, step: number, value: number, change: (v: number) => void, back: number) => (
    <label key={key} className="de-range"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => change(Number(e.target.value))} onDoubleClick={() => change(back)} /></label>
  );
  return (
    <>
      <details className="de-fold" open={!!a.levels || undefined}>
        <summary>{say('levels')}</summary>
        <Channels value={channel} changed={(c) => !!a.levels?.[c]} onPick={setChannel} />
        {seen && <svg className="de-histogram" viewBox={`0 0 ${S} ${S}`} preserveAspectRatio="none" role="img" aria-label={say('histogram')}><path d={shape} fill={CHANNEL_COLORS[channel]} /></svg>}
        {row('black', `${say('levelBlack')} (${Math.round(level.black * 255)})`, 0, 254, 1, Math.round(level.black * 255), (v) => setLevel({ black: Math.min(v / 255, level.white - 1 / 255) }), 0)}
        {row('mid', `${say('levelMid')} (${level.mid.toFixed(2)})`, -1, 1, 0.01, Math.log10(level.mid), (v) => setLevel({ mid: Math.round(10 ** v * 100) / 100 }), 0)}
        {row('white', `${say('levelWhite')} (${Math.round(level.white * 255)})`, 1, 255, 1, Math.round(level.white * 255), (v) => setLevel({ white: Math.max(v / 255, level.black + 1 / 255) }), 255)}
        {row('low', `${say('levelLow')} (${Math.round(level.low * 255)})`, 0, 255, 1, Math.round(level.low * 255), (v) => setLevel({ low: v / 255 }), 0)}
        {row('high', `${say('levelHigh')} (${Math.round(level.high * 255)})`, 0, 255, 1, Math.round(level.high * 255), (v) => setLevel({ high: v / 255 }), 255)}
        <div className="de-scale-bar">
          {seen && <button type="button" className="btn btn--secondary btn--sm" onClick={() => set({ levels: { ...a.levels, [channel]: autoLevels(seen[channel]) } })}>{say('levelsAuto')}</button>}
          {a.levels && <button type="button" className="btn btn--secondary btn--sm" onClick={() => set({ levels: undefined })}>{say('toneReset')}</button>}
        </div>
      </details>
      <details className="de-fold" open={!!a.curves || undefined}>
        <summary>{say('curves')}</summary>
        <Channels value={channel} changed={(c) => !!a.curves?.[c]} onPick={setChannel} />
        <CurveEditor points={a.curves?.[channel] ?? FLAT_CURVE} histogram={shape} color={CHANNEL_COLORS[channel]} onChange={(points) => onChange({ ...a, curves: { ...a.curves, [channel]: points } })} />
        {a.curves && <button type="button" className="btn btn--secondary btn--sm" onClick={() => set({ curves: undefined })}>{say('toneReset')}</button>}
      </details>
      <details className="de-fold" open={!!halftone || undefined}>
        <summary>{say('halftone')}</summary>
        <div className="de-pills" role="group" aria-label={say('halftone')}>
          <button type="button" aria-pressed={!halftone} onClick={() => { setPicking(null); set({ halftone: undefined }); }}>{say('effectOff')}</button>
          {HALFTONES.map(([kind, key]) => <button key={kind} type="button" aria-pressed={halftone?.kind === kind} onClick={() => set({ halftone: { ...(halftone ?? NEW_HALFTONE), kind } })}>{say(key)}</button>)}
        </div>
        {halftone && (
          <>
            {row('size', `${say('halftoneSize')} (${halftone.size}px)`, 2, 60, 1, halftone.size, (size) => set({ halftone: { ...halftone, size } }), 10)}
            {row('angle', `${say('halftoneAngle')} (${halftone.angle}°)`, 0, 90, 1, halftone.angle, (angle) => set({ halftone: { ...halftone, angle } }), 45)}
            <div className="de-paint-row">
              {(halftone.kind === 'color' ? ['paper'] as const : ['ink', 'paper'] as const).map((k) => <button key={k} type="button" className="de-chip" aria-label={say(k === 'ink' ? 'halftoneInk' : 'halftonePaper')} title={say(k === 'ink' ? 'halftoneInk' : 'halftonePaper')} aria-expanded={picking === k} style={{ background: halftone[k] }} onClick={() => setPicking(picking === k ? null : k)} />)}
            </div>
            {picking && <ColorArea color={halftone[picking]} opacity={1} used={used} solidOnly onChange={(c) => set({ halftone: { ...halftone, [picking]: c } })} />}
          </>
        )}
      </details>
      <details className="de-fold" open={!!bokeh || undefined}>
        <summary>{say('bokeh')}</summary>
        {row('radius', `${say('bokehRadius')} (${bokeh?.radius ?? 0}px)`, 0, 80, 1, bokeh?.radius ?? 0, (radius) => set({ bokeh: radius ? { ...(bokeh ?? NEW_BOKEH), radius } : undefined }), 0)}
        {bokeh && row('lights', say('bokehLights'), 0, 1, 0.02, bokeh.lights, (lights) => set({ bokeh: { ...bokeh, lights } }), 0.5)}
        {bokeh && row('focus', say('bokehFocus'), 0, 1, 0.02, bokeh.focus, (focus) => set({ bokeh: { ...bokeh, focus } }), 0)}
      </details>
    </>
  );
}

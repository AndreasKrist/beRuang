import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Minus, Pipette, Plus, RotateCw } from 'lucide-react';
import type { Editor } from '../editorStore';
import {
  formatDisplayP3, formatOklch, hexToOklch, isInSrgbGamut, oklchToHex, parseOklch, supportsDisplayP3, type OklchColor,
} from '../model/colorSpace';
import { newId, patternSources } from '../model/document';
import { FILTERS, NO_ADJUST, tidyAdjust } from '../model/adjust';
import { GRADIENTS, gradientStops } from '../model/colorPresets';
import { round } from '../model/geometry';
import { cropTo, imageBox } from '../model/crop';
import type { DesignImage, GradientPaint, ImagePaint, Paint } from '../model/types';
import { safeHttpUrl } from '../../utils/safeUrl';
import { ownFills } from '../model/network';
import { useSay, shownName, type StringKey } from '../strings';
import { colorIn, firstMode, sorted } from '../model/styles';
import { IconButton, NumberField, Popover, SelectField } from './controls';
import { holdBack } from './pending';

const PhotoLooks = lazy(() => import('./PhotoLooks'));
const PhotoTone = lazy(() => import('./PhotoTone'));

const FILTER_NAMES: Record<(typeof FILTERS)[number]['key'], StringKey> = {
  exposure: 'imgExposure', contrast: 'imgContrast', saturation: 'imgSaturation', highlights: 'fHighlights', shadows: 'fShadows', vibrance: 'fVibrance',
  temperature: 'fTemperature', tint: 'fTint', hue: 'fHue', sharpen: 'fSharpen', vignette: 'fVignette',
};

type Hsv = { h: number; s: number; v: number };

export function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1, 7), 16) || 0;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`.toUpperCase();
}

/** What a color runs into in a new gradient: lighter, or darker when it is light already. Both ends can be seen. */
export function secondColor(hex: string): string {
  const { h, s, v } = hexToHsv(hex);
  return v > 0.55 ? hsvToHex({ h: (h + 330) % 360, s: Math.min(1, s * 1.15 + 0.08), v: v * 0.62 }) : hsvToHex({ h: (h + 20) % 360, s: Math.max(0, s * 0.7), v: Math.min(1, v + 0.45) });
}

/** Accepts #RGB, #RRGGBB, with or without the #. */
export function readHex(text: string): string | null {
  const s = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${[...s].map((c) => c + c).join('')}`.toUpperCase();
  return /^[0-9a-f]{6}$/i.test(s) ? `#${s}`.toUpperCase() : null;
}

/** `onChange` also hears how see-through the color is, when that was typed along with it as #RRGGBBAA. */
export function HexField({ value, label, onChange }: { value: string; label: string; onChange: (hex: string, alpha?: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const take = (text: string) => {
    const alpha = /^#?[0-9a-f]{8}$/i.test(text.trim()) ? Math.round((parseInt(text.trim().slice(-2), 16) / 255) * 100) / 100 : undefined;
    const hex = readHex(alpha === undefined ? text : text.trim().slice(0, -2));
    if (hex && (hex !== value || alpha !== undefined)) onChange(hex, alpha);
  };
  const typed = useRef<string | null>(null);
  typed.current = draft;
  const commit = () => {
    const text = typed.current;
    typed.current = null;
    setDraft(null);
    if (text !== null) take(text);
  };
  const finish = useRef(commit);
  finish.current = commit;
  useEffect(() => (draft === null ? undefined : holdBack(() => finish.current())), [draft === null]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      className="de-hex" type="text" aria-label={label} autoComplete="off" spellCheck={false} maxLength={9} value={draft ?? value.slice(1, 7)}
      onFocus={(e) => e.currentTarget.select()} onBlur={commit}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        // A whole color counts at once, also when nobody leaves the field.
        if (/^#?[0-9a-f]{6}$/i.test(text.trim())) take(text);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}

const swatch = (p: Paint): string => {
  if (p.type === 'solid') {
    if (p.oklch && !isInSrgbGamut({ l: p.oklch[0], c: p.oklch[1], h: p.oklch[2] }) && supportsDisplayP3()) {
      return formatDisplayP3({ l: p.oklch[0], c: p.oklch[1], h: p.oklch[2] });
    }
    return p.color;
  }
  if (p.type === 'image') return 'repeating-conic-gradient(#B8B3A8 0 25%, #F2ECE0 0 50%) 0 0 / 8px 8px';
  if (p.type === 'noise') return 'radial-gradient(#16161A 1px, transparent 1px), radial-gradient(#8A8577 1px, #F2ECE0 1px)';
  if (p.type === 'pattern') return 'repeating-linear-gradient(45deg, #2653F5 0 3px, #E6ECFF 3px 6px)';
  const stops = [...p.stops].sort((a, b) => a.offset - b.offset).map((s) => `${s.color} ${round(s.offset * 100)}%`).join(', ');
  if (p.type === 'linear') return `linear-gradient(${p.angle}deg, ${stops})`;
  if (p.type === 'angular') return `conic-gradient(from ${p.angle}deg, ${stops})`;
  return `radial-gradient(closest-side, ${stops})`;
};
export const paintBackground = swatch;

interface ColorProps {
  color: string;
  opacity: number;
  oklch?: [number, number, number];
  used: string[];
  solidOnly?: boolean;
  onChange: (color: string, opacity: number, oklch?: [number, number, number]) => void;
}

export function ColorArea({ color, opacity, oklch: initialOklch, used, solidOnly, onChange }: ColorProps) {
  const say = useSay();
  const [space, setSpace] = useState<'hex' | 'oklch'>(initialOklch ? 'oklch' : 'hex');
  const [oklchDraft, setOklchDraft] = useState<string | null>(null);
  const [copiedOklch, setCopiedOklch] = useState(false);
  // Hue is lost in grays and black, so remember it while this stays open.
  const [memory, setMemory] = useState<Hsv>(() => hexToHsv(color));
  const real = hexToHsv(color);
  const hsv: Hsv = hsvToHex(memory) === color.toUpperCase() ? memory : real.s === 0 ? { ...real, h: memory.h } : real;
  const currentOklch: OklchColor = initialOklch
    ? { l: initialOklch[0], c: initialOklch[1], h: initialOklch[2] }
    : hexToOklch(color);
  const wideP3 = !isInSrgbGamut(currentOklch);
  const p3Ready = supportsDisplayP3();
  const previewBg = wideP3 && p3Ready ? formatDisplayP3(currentOklch) : color;
  const set = (next: Hsv) => { setMemory(next); onChange(hsvToHex(next), opacity, undefined); };
  const setOklch = (next: OklchColor) => {
    const hex = oklchToHex(next);
    setMemory(hexToHsv(hex));
    onChange(hex, opacity, [next.l, next.c, next.h]);
  };
  const commitOklchDraft = () => {
    const parsed = oklchDraft === null ? null : parseOklch(oklchDraft);
    setOklchDraft(null);
    if (parsed) setOklch(parsed);
  };
  const copyOklch = () => {
    const formatted = formatOklch(currentOklch, solidOnly ? 1 : opacity);
    void navigator.clipboard?.writeText(formatted).then(() => {
      setCopiedOklch(true);
      window.setTimeout(() => setCopiedOklch(false), 1200);
    }).catch(() => {});
  };
  const pad = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    set({ h: hsv.h, s: clamp((e.clientX - r.left) / r.width), v: 1 - clamp((e.clientY - r.top) / r.height) });
  };
  const canPick = 'EyeDropper' in window;
  return (
    <div className="de-color">
      <div className="de-tabs" role="group" aria-label={say('colorSpace')}>
        <button type="button" aria-pressed={space === 'hex'} onClick={() => setSpace('hex')}>Hex</button>
        <button type="button" aria-pressed={space === 'oklch'} onClick={() => setSpace('oklch')}>OkLCH</button>
      </div>
      {space === 'hex' ? (
        <>
          <div
            className="de-shade" role="slider" tabIndex={0} aria-label={say('shade')} aria-valuenow={Math.round(hsv.v * 100)} aria-valuetext={color}
            style={{ '--hue': `hsl(${hsv.h} 100% 50%)` } as React.CSSProperties}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pad(e); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) pad(e); }}
            onKeyDown={(e) => {
              const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, number[]>)[e.key];
              if (!d) return;
              e.preventDefault();
              const by = e.shiftKey ? 0.1 : 0.01;
              set({ h: hsv.h, s: Math.min(1, Math.max(0, hsv.s + d[0] * by)), v: Math.min(1, Math.max(0, hsv.v + d[1] * by)) });
            }}
          >
            <i style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: previewBg }} />
          </div>
          <div className="de-color__row">
            {canPick && (
              <IconButton label={say('pickColor')} onClick={async () => {
                try {
                  const picked = await new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper().open();
                  const hex = readHex(picked.sRGBHex);
                  if (hex) onChange(hex, opacity, undefined);
                } catch { /* Closed without picking. */ }
              }}><Pipette size={15} /></IconButton>
            )}
            <div className="de-sliders">
              <input className="de-hue" type="range" min={0} max={360} value={hsv.h} aria-label={say('hue')} onChange={(e) => set({ ...hsv, h: Number(e.target.value) })} />
              {!solidOnly && <input
                className="de-alpha" type="range" min={0} max={100} value={Math.round(opacity * 100)} aria-label={say('opacity')}
                style={{ '--c': color } as React.CSSProperties} onChange={(e) => onChange(color, Number(e.target.value) / 100, initialOklch)}
              />}
            </div>
          </div>
          <div className="de-color__row">
            <HexField value={color} label={say('hex')} onChange={(hex, alpha) => onChange(hex, solidOnly ? opacity : alpha ?? opacity, undefined)} />
            {!solidOnly && <NumberField label={say('opacity')} icon="%" value={Math.round(opacity * 100)} min={0} max={100} mixedLabel="" onChange={(v) => onChange(color, v / 100, initialOklch)} />}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="de-chip" style={{ background: previewBg, width: 28, height: 28, flexShrink: 0 }} title={previewBg} />
            <div style={{ flex: 1, minWidth: 0, fontSize: 11 }}>
              <div>{wideP3 ? (p3Ready ? say('p3Active') : say('p3Fallback')) : 'sRGB'}</div>
              <div style={{ opacity: 0.7 }}>{color}</div>
            </div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={copyOklch} title={say('copyOklch')}>
              {copiedOklch ? <Check size={12} /> : <Copy size={12} />}
              <span>{copiedOklch ? say('copied') : 'oklch()'}</span>
            </button>
          </div>
          <label className="de-range">
            <span>L ({Math.round(currentOklch.l * 100)}%)</span>
            <input type="range" min={0} max={1} step={0.005} value={currentOklch.l} onChange={(e) => setOklch({ ...currentOklch, l: Number(e.target.value) })} />
          </label>
          <label className="de-range">
            <span>C ({currentOklch.c.toFixed(3)})</span>
            <input type="range" min={0} max={0.37} step={0.002} value={Math.min(0.37, currentOklch.c)} onChange={(e) => setOklch({ ...currentOklch, c: Number(e.target.value) })} />
          </label>
          <label className="de-range">
            <span>H ({Math.round(currentOklch.h)}°)</span>
            <input type="range" min={0} max={360} step={1} value={currentOklch.h} onChange={(e) => setOklch({ ...currentOklch, h: Number(e.target.value) })} />
          </label>
          <input
            className="de-hex"
            type="text"
            aria-label={say('oklchInput')}
            spellCheck={false}
            value={oklchDraft ?? formatOklch(currentOklch)}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setOklchDraft(e.target.value)}
            onBlur={commitOklchDraft}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitOklchDraft(); } }}
          />
          {!solidOnly && <NumberField label={say('opacity')} icon="%" value={Math.round(opacity * 100)} min={0} max={100} mixedLabel="" onChange={(v) => onChange(color, v / 100, [currentOklch.l, currentOklch.c, currentOklch.h])} />}
        </div>
      )}
      {used.length > 0 && (
        <div className="de-used">
          <span>{say('usedColors')}</span>
          <div>{used.map((c) => <button key={c} type="button" className="de-chip" aria-label={c} title={c} style={{ background: c }} onClick={() => onChange(c, opacity, undefined)} />)}</div>
        </div>
      )}
    </div>
  );
}

/** Colors in the file, most used first. */
export function useUsedColors(editor: Editor): string[] {
  return useMemo(() => {
    const count = new Map<string, number>();
    const { nodes } = editor.state.doc;
    for (const n of Object.values(nodes)) {
      for (const p of [...n.fills, ...n.strokes, ...ownFills(n)]) if (p.type === 'solid') count.set(p.color.toUpperCase(), (count.get(p.color.toUpperCase()) ?? 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([c]) => c);
  }, [editor]);
}

/** A color with its picker. Named colors of the file come first. */
export function ColorRow({ editor, label, color, onChange }: { editor: Editor; label: string; color: string; onChange: (color: string) => void }) {
  const say = useSay();
  const used = useUsedColors(editor);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <div className="de-paint-row">
      <button type="button" className="de-chip" aria-label={say('editColor', { name: label })} aria-expanded={!!anchor} style={{ background: color }} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} />
      <span className="de-paint-name">{label}</span>
      <HexField value={color} label={label} onChange={onChange} />
      {anchor && <Popover anchor={anchor} label={label} onClose={() => setAnchor(null)}><ColorArea color={color} opacity={1} used={[...new Set([...namedColors(editor), ...used])].slice(0, 24)} solidOnly onChange={onChange} /></Popover>}
    </div>
  );
}

/** The named colors of the file, as they are in the first mode. */
export const namedColors = (editor: Editor): string[] => {
  const { styles } = editor.state.doc;
  return sorted(styles.colors).map((c) => colorIn(styles, c, firstMode(styles)).slice(0, 7).toUpperCase());
};

interface Props {
  editor: Editor;
  paint: Paint;
  /** Layers this fill is on. A pattern can't be made from one of them or from what they're in. */
  nodeIds?: string[];
  /** Strokes can't hold images. */
  allowImage: boolean;
  onChange: (paint: Paint) => void;
  onPickImage: () => void;
  onEditGradientOnCanvas?: () => void;
  onEditCropOnCanvas?: () => void;
  /** Another picture from the photo search. */
  onPickPhoto?: () => void;
  /** The layer a picture is cropped in. */
  box?: { width: number; height: number };
}

export function PaintEditor({ editor, paint, nodeIds = [], allowImage, onChange, onPickImage, onEditGradientOnCanvas, onEditCropOnCanvas, onPickPhoto, box }: Props) {
  const say = useSay();
  const used = useUsedColors(editor);
  const credit = paint.type === 'image' ? editor.state.doc.images[paint.imageId]?.credit : undefined;
  const file = paint.type === 'image' ? editor.state.doc.images[paint.imageId] : undefined;
  const [active, setActive] = useState(0);
  const types = [
    { value: 'solid', label: say('solid') },
    { value: 'linear', label: say('linear') },
    { value: 'radial', label: say('radial') },
    { value: 'angular', label: say('angular') },
    { value: 'diamond', label: say('diamond') },
    ...(allowImage ? [
      { value: 'image', label: say('image') },
      { value: 'noise', label: say('noise') },
      { value: 'pattern', label: say('pattern') },
    ] : []),
  ] as { value: Paint['type']; label: string }[];
  const base = { id: paint.id, visible: paint.visible, opacity: paint.opacity, ...(paint.blendMode ? { blendMode: paint.blendMode } : {}) };
  const isGrad = (p: Paint): p is GradientPaint => p.type === 'linear' || p.type === 'radial' || p.type === 'angular' || p.type === 'diamond';
  const color = paint.type === 'solid' ? paint.color : isGrad(paint) ? paint.stops[0].color.slice(0, 7) : '#2653F5';
  const frames = useMemo(
    () => patternSources(editor.state.doc.nodes, nodeIds),
    [editor, nodeIds.join()],
  );

  const switchTo = (type: Paint['type']) => {
    if (type === paint.type) return;
    if (type === 'image') { onPickImage(); return; }
    if (type === 'solid') onChange({ ...base, type, color });
    else if (type === 'noise') onChange({ ...base, type: 'noise', amount: 0.35, size: 2, mono: true });
    else if (type === 'pattern') {
      const firstImg = Object.keys(editor.state.doc.images)[0];
      const firstFrame = frames[0]?.id;
      onChange({
        ...base,
        type: 'pattern',
        ...(firstImg ? { imageId: firstImg } : firstFrame ? { sourceFrameId: firstFrame } : {}),
        scale: 1,
        spacing: 0,
        offsetX: 0,
        offsetY: 0,
      });
    } else if (isGrad(paint)) onChange({ ...paint, type });
    else onChange({ ...base, type, angle: 180, stops: [{ offset: 0, color }, { offset: 1, color: secondColor(color) }] });
  };

  return (
    <div className="de-paint">
      <div className="de-tabs" role="group" aria-label={say('paintType')}>
        {types.map((t) => <button key={t.value} type="button" aria-pressed={paint.type === t.value} onClick={() => switchTo(t.value)}>{t.label}</button>)}
      </div>
      {paint.type === 'solid' && (
        <ColorArea
          color={paint.color}
          opacity={paint.opacity}
          oklch={paint.oklch}
          used={used}
          onChange={(c, opacity, oklch) => onChange({
            ...paint,
            color: c,
            opacity,
            oklch,
            style: c === paint.color && !oklch ? paint.style : undefined,
          })}
        />
      )}
      {isGrad(paint) && (
        <>
          <GradientEditor paint={paint} active={Math.min(active, paint.stops.length - 1)} onActive={setActive} used={used} onChange={onChange} />
          {paint.type === 'linear' && onEditGradientOnCanvas && (
            <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={onEditGradientOnCanvas}>
              {say('editGradientCanvas')}
            </button>
          )}
        </>
      )}
      {paint.type === 'image' && (
        <div className="de-image-fill">
          <div className="de-with-button">
            <button type="button" className="btn btn--secondary btn--sm" onClick={onPickImage}>{say('replaceImage')}</button>
            {onPickPhoto && <button type="button" className="btn btn--secondary btn--sm" onClick={onPickPhoto}>{say('fromPhotos')}</button>}
            {onEditCropOnCanvas && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  if (paint.fit !== 'fill') onChange({ ...paint, fit: 'fill' });
                  onEditCropOnCanvas();
                }}
              >
                {say('cropImage')}
              </button>
            )}
          </div>
          <SelectField label={say('fit')} value={paint.fit} onChange={(fit) => onChange({ ...paint, fit })} options={[
            { value: 'fill', label: say('fitFill') }, { value: 'fit', label: say('fitFit') }, { value: 'stretch', label: say('fitStretch') },
          ]} />
          {paint.fit === 'fill' && file && box && <CropPreview editor={editor} paint={paint} file={file} box={box} onChange={onChange} />}
          <p className="de-hint">{say('cropHint')}</p>
          {paint.fit === 'fill' && ([['cropZoom', 'zoom', 1, 10], ['cropX', 'panX', -1, 1], ['cropY', 'panY', -1, 1]] as const).map(([name, key, min, max]) => {
            // The picture goes the way the slider goes. Without anything cut off on that side there is nothing to move.
            const way = key === 'zoom' ? 1 : -1;
            const shown = file && box ? imageBox(paint, file.width, file.height, box.width, box.height) : null;
            const stuck = !!shown && ((key === 'panX' && shown.width <= box!.width + 0.5) || (key === 'panY' && shown.height <= box!.height + 0.5));
            return (
              <label key={key} className="de-range" title={stuck ? say('cropStuck') : undefined}>
                <span>{say(name)}</span>
                <input type="range" min={min} max={max} step={0.01} disabled={stuck} value={paint[key] * way || 0} onChange={(e) => onChange({ ...paint, [key]: Number(e.target.value) * way || 0 })} />
              </label>
            );
          })}
          {paint.fit === 'fill' && (paint.zoom !== 1 || paint.panX !== 0 || paint.panY !== 0) && (
            <button type="button" className="de-link" onClick={() => onChange({ ...paint, zoom: 1, panX: 0, panY: 0 })}>
              {say('resetCrop')}
            </button>
          )}
          <NumberField label={say('opacity')} icon="%" value={Math.round(paint.opacity * 100)} min={0} max={100} mixedLabel="" onChange={(v) => onChange({ ...paint, opacity: v / 100 })} />
          {credit && <p className="de-hint">{say('photoBy', { by: credit.by, license: credit.license })} <a className="de-link" href={safeHttpUrl(credit.source)} target="_blank" rel="noopener noreferrer">{say('photoSource')}</a></p>}
          <Suspense fallback={null}><PhotoLooks adjust={paint.adjust} used={used} onChange={(adjust) => onChange({ ...paint, adjust })} /></Suspense>
          {(['light', 'color', 'detail'] as const).map((group) => (
            <details key={group} className="de-fold" >
              <summary>{say(({ light: 'fLight', color: 'fColor', detail: 'fDetail' } as const)[group])}</summary>
              {FILTERS.filter((f) => f.group === group).map(({ key, min }) => (
                <label key={key} className="de-range">
                  <span>{say(FILTER_NAMES[key])}</span>
                  <input
                    type="range" min={min} max={1} step={0.02} value={paint.adjust?.[key] ?? 0}
                    onDoubleClick={() => onChange({ ...paint, adjust: tidyAdjust({ ...(paint.adjust ?? NO_ADJUST), [key]: 0 }) })}
                    onChange={(e) => onChange({ ...paint, adjust: tidyAdjust({ ...(paint.adjust ?? NO_ADJUST), [key]: Number(e.target.value) }) })}
                  />
                </label>
              ))}
            </details>
          ))}
          <Suspense fallback={null}><PhotoTone editor={editor} imageId={paint.imageId} adjust={paint.adjust} used={used} onChange={(adjust) => onChange({ ...paint, adjust })} /></Suspense>
          {paint.adjust && (
            <button type="button" className="de-link" onClick={() => onChange({ ...paint, adjust: undefined })}>
              {say('resetAdjust')}
            </button>
          )}
        </div>
      )}
      {paint.type === 'noise' && (
        <div className="de-image-fill">
          <label className="de-range">
            <span>{say('noiseAmount')} ({Math.round(paint.amount * 100)}%)</span>
            <input type="range" min={0.05} max={1} step={0.01} value={paint.amount} onChange={(e) => onChange({ ...paint, amount: Number(e.target.value) })} />
          </label>
          <label className="de-range">
            <span>{say('noiseSize')} ({paint.size}px)</span>
            <input type="range" min={1} max={16} step={1} value={paint.size} onChange={(e) => onChange({ ...paint, size: Number(e.target.value) })} />
          </label>
          <label className="de-check">
            <input type="checkbox" checked={paint.mono} onChange={(e) => onChange({ ...paint, mono: e.target.checked })} />
            <span>{paint.mono ? say('noiseMono') : say('noiseColor')}</span>
          </label>
          <NumberField label={say('opacity')} icon="%" value={Math.round(paint.opacity * 100)} min={0} max={100} mixedLabel="" onChange={(v) => onChange({ ...paint, opacity: v / 100 })} />
        </div>
      )}
      {paint.type === 'pattern' && (
        <div className="de-image-fill">
          <div className="de-with-button">
            <button type="button" className="btn btn--secondary btn--sm" onClick={onPickImage}>{say('chooseImage')}</button>
          </div>
          {frames.length > 0 && (
            <SelectField
              label={say('patternFrame')}
              value={paint.sourceFrameId ?? '-'}
              options={[{ value: '-', label: say('patternUseImage') }, ...frames.map((f) => ({ value: f.id, label: shownName(f.name) }))]}
              onChange={(fid) => onChange({ ...paint, sourceFrameId: fid === '-' ? undefined : fid, ...(fid === '-' ? {} : { imageId: undefined }) })}
            />
          )}
          <SelectField<'repeat' | 'cover' | 'contain'> label={say('patternShow')} value={paint.contain ? 'contain' : paint.cover ? 'cover' : 'repeat'}
            options={[{ value: 'repeat', label: say('repeat') }, { value: 'cover', label: say('fitFill') }, { value: 'contain', label: say('fitFit') }]}
            onChange={(how) => onChange({ ...paint, cover: how === 'cover' || undefined, contain: how === 'contain' || undefined })} />
          {!paint.cover && !paint.contain && <label className="de-range">
            <span>{say('patternScale')} ({Math.round(paint.scale * 100)}%)</span>
            <input type="range" min={0.1} max={4} step={0.05} value={paint.scale} onChange={(e) => onChange({ ...paint, scale: Number(e.target.value) })} />
          </label>}
          {!paint.cover && !paint.contain && <label className="de-range">
            <span>{say('patternSpacing')} ({paint.spacing}px)</span>
            <input type="range" min={0} max={120} step={1} value={paint.spacing} onChange={(e) => onChange({ ...paint, spacing: Number(e.target.value) })} />
          </label>}
          {!paint.cover && !paint.contain && <div className="de-grid">
            <NumberField label={say('patternOffsetX')} icon="X" min={-500} max={500} value={paint.offsetX} mixedLabel="" onChange={(offsetX) => onChange({ ...paint, offsetX })} />
            <NumberField label={say('patternOffsetY')} icon="Y" min={-500} max={500} value={paint.offsetY} mixedLabel="" onChange={(offsetY) => onChange({ ...paint, offsetY })} />
          </div>}
          <NumberField label={say('opacity')} icon="%" value={Math.round(paint.opacity * 100)} min={0} max={100} mixedLabel="" onChange={(v) => onChange({ ...paint, opacity: v / 100 })} />
        </div>
      )}
    </div>
  );
}

/** The layer in small, with what is cut off around it. Dragging moves the picture; so do the arrow keys. */
function CropPreview({ editor, paint, file, box, onChange }: { editor: Editor; paint: ImagePaint; file: DesignImage; box: { width: number; height: number }; onChange: (p: Paint) => void }) {
  const say = useSay();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    void editor.picture?.(file.id).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [editor, file.id]);
  const drag = useRef<{ x: number; y: number; from: ImagePaint } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const image = imageBox(paint, file.width, file.height, box.width, box.height);
  const moveBy = (from: ImagePaint, dx: number, dy: number) => {
    const at = imageBox(from, file.width, file.height, box.width, box.height);
    const x = Math.min(0, Math.max(box.width - at.width, at.x + dx));
    const y = Math.min(0, Math.max(box.height - at.height, at.y + dy));
    onChange({ ...paint, ...cropTo({ ...at, x, y }, file.width, file.height, box.width, box.height) });
  };
  const part = (v: number, of: number) => `${(v / of) * 100}%`;
  if (!url) return null;
  const wide = box.width / box.height;
  return (
    <div
      ref={el} className="de-crop-view" role="group" tabIndex={0} aria-label={say('cropDrag')} title={say('cropDrag')}
      style={{ aspectRatio: `${box.width} / ${box.height}`, width: wide >= 1.4 ? '100%' : `${Math.max(20, Math.round((wide / 1.4) * 100))}%` }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, from: paint }; }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const k = box.width / el.current!.clientWidth;
        moveBy(drag.current.from, (e.clientX - drag.current.x) * k, (e.clientY - drag.current.y) * k);
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
        if (!d) return;
        e.preventDefault();
        const step = (e.shiftKey ? 0.1 : 0.02) * Math.min(box.width, box.height);
        moveBy(paint, d[0] * step, d[1] * step);
      }}
    >
      <img src={url} alt="" draggable={false} style={{ left: part(image.x, box.width), top: part(image.y, box.height), width: part(image.width, box.width), height: part(image.height, box.height), transform: paint.flipX || paint.flipY ? `scale(${paint.flipX ? -1 : 1}, ${paint.flipY ? -1 : 1})` : undefined }} />
    </div>
  );
}

function GradientEditor({ paint, active, onActive, used, onChange }: {
  paint: GradientPaint; active: number; onActive: (i: number) => void; used: string[]; onChange: (p: Paint) => void;
}) {
  const say = useSay();
  const bar = useRef<HTMLDivElement>(null);
  const stop = paint.stops[active];
  const alpha = stop.color.length === 9 ? parseInt(stop.color.slice(7), 16) / 255 : 1;
  // Two fields can be taken over right after each other, before this is drawn again: always go on from the latest.
  const latest = useRef(paint);
  latest.current = paint;
  const setStop = (i: number, change: Partial<(typeof paint.stops)[0]>) => {
    latest.current = { ...latest.current, stops: latest.current.stops.map((s, j) => (j === i ? { ...s, ...change } : s)) };
    onChange(latest.current);
  };
  const alphaOf = (hex: string) => (hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1);
  const offsetAt = (x: number) => {
    const r = bar.current!.getBoundingClientRect();
    return round(Math.min(1, Math.max(0, (x - r.left) / r.width)), 3);
  };
  return (
    <>
      <ul className="de-maps" aria-label={say('gradientPresets')}>
        {GRADIENTS.map((p, i) => (
          <li key={i}><button type="button" aria-label={`${say('gradientPresets')} ${i + 1}`} style={{ background: paintBackground({ ...paint, type: p.type, angle: p.angle, stops: gradientStops(p.colors) }) }} onClick={() => { onActive(0); onChange({ ...paint, type: p.type, angle: p.angle, stops: gradientStops(p.colors) }); }} /></li>
        ))}
      </ul>
      <div className="de-stops" ref={bar} style={{ '--g': paintBackground({ ...paint, type: 'linear', angle: 90 }) } as React.CSSProperties}>
        {paint.stops.map((s, i) => (
          <button
            key={i} type="button" aria-label={say('stop', { n: i + 1 })} aria-pressed={i === active}
            style={{ left: `${s.offset * 100}%`, '--c': s.color } as React.CSSProperties}
            onPointerDown={(e) => { onActive(i); e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setStop(i, { offset: offsetAt(e.clientX) }); }}
            onKeyDown={(e) => {
              const d = e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0;
              if (d) { e.preventDefault(); setStop(i, { offset: round(Math.min(1, Math.max(0, s.offset + d)), 3) }); }
            }}
          />
        ))}
      </div>
      <div className="de-color__row">
        {(paint.type === 'linear' || paint.type === 'angular' || paint.type === 'diamond') && (
          <NumberField label={say('angle')} icon={<RotateCw size={12} />} unit="°" value={paint.angle} mixedLabel="" onChange={(angle) => onChange({ ...paint, angle: ((angle % 360) + 360) % 360 })} />
        )}
        <IconButton label={say('addStop')} disabled={paint.stops.length >= 8} onClick={() => {
          const sorted = [...paint.stops].sort((a, b) => a.offset - b.offset);
          const at = sorted.indexOf(stop);
          const next = sorted[at + 1] ?? sorted[at - 1];
          onChange({ ...paint, stops: [...paint.stops, { offset: round((stop.offset + next.offset) / 2, 3), color: stop.color }] });
          onActive(paint.stops.length);
        }}><Plus size={15} /></IconButton>
        <IconButton label={say('removeStop')} disabled={paint.stops.length <= 2} onClick={() => {
          onChange({ ...paint, stops: paint.stops.filter((_, i) => i !== active) });
          onActive(Math.max(0, active - 1));
        }}><Minus size={15} /></IconButton>
      </div>
      <ColorArea
        key={active} color={stop.color.slice(0, 7)} opacity={alpha} used={used}
        onChange={(c, a) => {
          // Only what really changed counts: the other half may be from before the last change.
          const was = latest.current.stops[active].color;
          const [color, see] = [c === stop.color.slice(0, 7) ? was.slice(0, 7) : c, Math.abs(a - alpha) < 0.001 ? alphaOf(was) : a];
          setStop(active, { color: see < 1 ? `${color}${Math.round(see * 255).toString(16).padStart(2, '0').toUpperCase()}` : color });
        }}
      />
    </>
  );
}

export const newSolid = (color: string): Paint => ({ id: newId(), type: 'solid', color, opacity: 1, visible: true });

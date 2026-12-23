import { List, ListOrdered, Pilcrow, WrapText } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Actions } from '../actions';
import { setList, parasOf, type ListKind } from '../model/paragraphs';
import { TEXT_EFFECTS, textEffect, type TextEffect } from '../model/textEffects';
import type { DesignNode } from '../model/types';
import { presetPicture, presetWarp, WARP_PRESETS, type WarpPreset } from '../model/warpPresets';
import type { StringKey } from '../strings';
import { IconButton, NumberField, SelectField, shared } from './controls';
import type { Part } from './PropertiesPanel';

/** The paragraphs a list button is about: where the cursor or selection is, or all of them. */
export function toggleList(actions: Actions, nodes: DesignNode[], kind: ListKind): void {
  const { editingText, textRange } = actions.editor.state;
  const at = (n: DesignNode) => (editingText === n.id && textRange ? textRange : { start: 0, end: n.text?.length ?? 0 });
  const on = nodes.every((n) => isListed(n, at(n), kind));
  actions.editor.edit((e) => nodes.forEach((n) => e.patch(n.id, setList(e.nodes[n.id], at(n).start, at(n).end, on ? null : kind))));
}
const isListed = (n: DesignNode, r: { start: number; end: number }, kind: ListKind): boolean =>
  parasOf(n).filter((p) => p.start <= r.end && p.end >= r.start).every((p) => p.list === kind);

/** Lists, room between paragraphs, and cutting long text off. */
export function ParagraphControls({ actions, nodes, say, range }: Part & { range: { start: number; end: number } | null }) {
  const listed = (kind: ListKind) => nodes.every((n) => isListed(n, range ?? { start: 0, end: n.text?.length ?? 0 }, kind));
  const set = (change: Partial<NonNullable<DesignNode['textStyle']>>, key: string) => actions.patch((n) => ({ textStyle: { ...n.textStyle!, ...change } }), key);
  const upright = nodes.some((n) => n.textStyle!.vertical);
  const direct = (to: 'across' | 'rl' | 'lr') => actions.patch((n) => ({
    textStyle: { ...n.textStyle!, vertical: to === 'across' ? undefined : to },
    // The box was made for the other direction.
    ...(!!n.textStyle!.vertical !== (to !== 'across') ? { textPath: undefined, textResize: 'auto-width' as const } : {}),
  }));
  return (
    <>
      <SelectField<'across' | 'rl' | 'lr'> label={say('textDirection')} value={shared(nodes, (n) => n.textStyle!.vertical ?? 'across')} mixedLabel={say('mixed')}
        options={[{ value: 'across', label: say('textAcross') }, { value: 'rl', label: say('textDownRight') }, { value: 'lr', label: say('textDownLeft') }]} onChange={direct} />
      {!upright && <div className="de-buttons">
        <div role="group" aria-label={say('lists')}>
          <IconButton label={say('listBullets')} on={listed('bullet')} onClick={() => toggleList(actions, nodes, 'bullet')}><List size={15} /></IconButton>
          <IconButton label={say('listNumbers')} on={listed('number')} onClick={() => toggleList(actions, nodes, 'number')}><ListOrdered size={15} /></IconButton>
        </div>
      </div>}
      <div className="de-grid">
        <NumberField label={say('paragraphSpacing')} icon={<Pilcrow size={13} />} min={0} max={1000} value={shared(nodes, (n) => n.textStyle!.paragraphSpacing ?? 0)} mixedLabel={say('mixed')} onChange={(v) => set({ paragraphSpacing: v || undefined }, 'paragraphSpacing')} />
        {!upright && <NumberField label={say('maxLines')} icon={<WrapText size={13} />} min={0} max={999} places={0} value={shared(nodes, (n) => n.textStyle!.maxLines ?? 0)} mixedLabel={say('mixed')} onChange={(v) => set({ maxLines: v || undefined }, 'maxLines')} />}
      </div>
    </>
  );
}

export const FX_NAMES: Record<TextEffect, StringKey> = { none: 'fxNone', shadow: 'fxShadow', lift: 'fxLift', outline: 'fxOutline', neon: 'fxNeon', echo: 'fxEcho', splice: 'fxSplice', glitch: 'fxGlitch' };
const LOOKS: Record<TextEffect, CSSProperties> = {
  none: {}, shadow: { textShadow: '1.5px 1.5px 2px rgb(22 22 26 / 0.45)' }, lift: { textShadow: '0 2px 7px rgb(22 22 26 / 0.55)' },
  outline: { color: 'transparent', WebkitTextStroke: '1px var(--color-ink)' }, neon: { color: '#FFF0F8', textShadow: '0 0 2px #EC3D96, 0 0 5px #EC3D96, 0 0 11px #EC3D96' },
  echo: { textShadow: '2px 2px 0 rgb(22 22 26 / 0.4), 4px 4px 0 rgb(22 22 26 / 0.2)' }, splice: { color: '#FFFFFF', WebkitTextStroke: '1px var(--color-ink)', textShadow: '2px 2px 0 #9AA8C9' },
  glitch: { textShadow: '-1.5px 0 0 #00D5E8, 1.5px 0 0 #FF2E7E' },
};

const WARP_NAMES: Record<WarpPreset, StringKey> = { arc: 'warpArc', arch: 'warpArch', bulge: 'warpBulge', flag: 'warpFlag', wave: 'warpWave', rise: 'warpRise', taper: 'warpTaper', squeeze: 'warpSqueeze', twist: 'warpTwist' };

/** Ready-made bends with one slider. The handles for the rest are under Free transform. */
function WarpPresets({ actions, nodes, say }: Part) {
  const preset = shared(nodes, (n) => n.warp?.preset ?? '');
  const amount = shared(nodes, (n) => Math.round((n.warp?.amount ?? 0) * 100));
  const bend = (kind: WarpPreset, v: number, key?: string) => actions.patch((n) => ({ warp: presetWarp(kind, v / 100, n) ?? { ...presetWarp(kind, 0.01, n)!, amount: 0 } }), key);
  return (
    <details className="de-fold" open={!!preset || undefined}>
      <summary>{say('textWarp')}</summary>
      <ul className="de-effects de-warps" aria-label={say('textWarp')}>
        <li><button type="button" aria-pressed={nodes.every((n) => !n.warp)} onClick={() => actions.patch({ warp: undefined })}><svg viewBox="0 0 60 36" aria-hidden="true"><path d="M8 9h44M8 18h44M8 27h44" /></svg><span>{say('fxNone')}</span></button></li>
        {WARP_PRESETS.map((kind) => (
          <li key={kind}><button type="button" aria-pressed={preset === kind} onClick={() => bend(kind, typeof amount === 'number' && amount ? amount : 50)}><svg viewBox="-6 -8 72 52" aria-hidden="true"><path d={presetPicture(kind, 60, 36)} /></svg><span>{say(WARP_NAMES[kind])}</span></button></li>
        ))}
      </ul>
      {preset && WARP_PRESETS.includes(preset as WarpPreset) && (
        <label className="de-range">
          <span>{say('warpAmount')} ({typeof amount === 'number' ? `${amount}%` : say('mixed')})</span>
          <input type="range" min={-100} max={100} step={1} value={typeof amount === 'number' ? amount : 0} onChange={(e) => bend(preset as WarpPreset, Number(e.target.value), 'text-warp')} />
        </label>
      )}
    </details>
  );
}

/** One-click looks, and a slider that bends the line. */
export function TextEffectControls({ actions, nodes, say }: Part) {
  const curve = shared(nodes, (n) => Math.round((n.textPath?.curve ?? 0) * 100));
  const bend = (v: number) => actions.patch((n) => ({
    textPath: v ? { targetId: '', offset: 0, align: 'center', flip: false, length: n.textPath?.length, curve: v / 100 } : undefined,
    // Bent text is one line, however its box was.
    ...(v && n.textResize !== 'auto-width' ? { textResize: 'auto-width' as const } : {}),
  }), 'text-curve');
  return (
    <>
      <ul className="de-effects" aria-label={say('textEffects')}>
        {TEXT_EFFECTS.map((kind) => (
          <li key={kind}>
            <button type="button" onClick={() => actions.patch((n) => textEffect(n, kind))}><b aria-hidden="true" style={LOOKS[kind]}>Aa</b><span>{say(FX_NAMES[kind])}</span></button>
          </li>
        ))}
      </ul>
      {nodes.every((n) => !n.textPath?.targetId && !n.textStyle?.vertical) && (
        <label className="de-range">
          <span>{say('textCurve')} ({typeof curve === 'number' ? `${curve}%` : say('mixed')})</span>
          <input type="range" min={-100} max={100} step={1} value={typeof curve === 'number' ? curve : 0} onChange={(e) => { const v = Number(e.target.value); bend(Math.abs(v) < 3 ? 0 : v); }} onDoubleClick={() => bend(0)} />
        </label>
      )}
      <WarpPresets actions={actions} nodes={nodes} say={say} />
    </>
  );
}

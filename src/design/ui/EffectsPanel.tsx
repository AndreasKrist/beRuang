import { ArrowDownFromLine, Eye, EyeOff, Expand, Grid3x3, Minus, Plus, RotateCw, Square } from 'lucide-react';
import { useState } from 'react';
import { useStore } from 'zustand';
import { newId } from '../model/document';
import { isBlur, isShade, type ShadeEffect } from '../model/effects';
import { addShadowToken, shadowTokens } from '../model/styles';
import type { Effect } from '../model/types';
import { IconButton, NumberField, Popover, Section, SelectField, shared } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';
import type { Part } from './PropertiesPanel';

/** A new effect of a kind, keeping what it has in common with the one it replaces. */
export function newEffect(type: Effect['type'], old?: Effect): Effect {
  const base = { id: old?.id ?? newId(), visible: old?.visible ?? true };
  const color = old && isShade(old) ? { color: old.color, opacity: old.opacity } : null;
  const blur = old && 'blur' in old ? old.blur : 12;
  switch (type) {
    case 'layer-blur': case 'background-blur': return { ...base, type, blur };
    case 'texture': return { ...base, type, amount: 0.5, size: 1, mono: true, opacity: 0.5 };
    case 'outer-glow': case 'inner-glow': return { ...base, type, ...(color ?? { color: '#FFC928', opacity: 0.8 }), blur: old && 'blur' in old ? old.blur : 24, spread: 2 };
    default: return { ...base, type, ...(color ?? { color: '#000000', opacity: 0.2 }), x: old && 'x' in old ? old.x : 0, y: old && 'y' in old ? old.y : 4, blur };
  }
}

export function EffectsPanel({ actions, nodes, say }: Part) {
  const [open, setOpen] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const styles = useStore(actions.editor.store, (s) => s.doc.styles);
  const shadows = shadowTokens(styles);
  const shadowTok = shared(nodes, (n) => n.tokenRefs?.shadow ?? '-');
  const used = useUsedColors(actions.editor);
  const list = nodes[0].effects;
  const same = nodes.every((n) => JSON.stringify(n.effects.map((e) => ({ ...e, id: 0 }))) === JSON.stringify(list.map((e) => ({ ...e, id: 0 }))));
  const set = (next: Effect[], key?: string) => actions.patch((n) => ({
    effects: next,
    ...(n.tokenRefs?.shadow ? { tokenRefs: { ...n.tokenRefs, shadow: undefined } } : {}),
  }), key && `effects${key}`);
  const change = (i: number, next: Effect, key?: string) => set(list.map((e, j) => (j === i ? next : e)), key && `${key}${i}`);
  // What works along the inside edge, or behind the layer, needs a shape.
  const boxed = nodes.every((n) => !['text', 'group', 'line'].includes(n.type));
  const options: { value: Effect['type']; label: string }[] = [
    { value: 'drop-shadow', label: say('dropShadow') },
    ...(boxed ? [{ value: 'inner-shadow' as const, label: say('innerShadow') }] : []),
    { value: 'outer-glow', label: say('outerGlow') },
    ...(boxed ? [{ value: 'inner-glow' as const, label: say('innerGlow') }] : []),
    { value: 'layer-blur', label: say('layerBlur') },
    ...(boxed ? [{ value: 'background-blur' as const, label: say('backgroundBlur') }] : []),
    { value: 'texture', label: say('textureEffect') },
  ];
  const picked = open && same ? list[open.index] : null;
  return (
    <Section title={say('effects')} action={(
      <IconButton label={say('addEffect')} onClick={() => set([...(same ? list : []), newEffect('drop-shadow')])}><Plus size={15} /></IconButton>
    )}>
      {(shadows.length > 0 || (nodes.length === 1 && list.length > 0 && shadowTok === '-')) && (
        <div className="de-with-button">
          {shadows.length > 0 && (
            <SelectField
              label={say('shadowTokens')}
              value={shadowTok}
              mixedLabel={say('mixed')}
              options={[{ value: '-', label: say('tokenNone') }, ...shadows.map((t) => ({ value: t.id, label: t.name }))]}
              onChange={(id) => actions.patch((n) => ({ tokenRefs: { ...(n.tokenRefs ?? {}), shadow: id === '-' ? undefined : id } }))}
            />
          )}
          {nodes.length === 1 && list.length > 0 && shadowTok === '-' && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => {
                const [n] = nodes;
                actions.editor.edit((e) => {
                  const id = addShadowToken(e, `${n.name} shadow`, n.effects);
                  e.patch(n.id, { tokenRefs: { ...(n.tokenRefs ?? {}), shadow: id } });
                });
              }}
            >
              {say('saveShadowToken')}
            </button>
          )}
        </div>
      )}
      {!same && <p className="de-hint">{say('mixedPaints')}</p>}
      {same && list.map((e, i) => (
        <div className="de-effect" key={e.id} data-off={!e.visible || undefined}>
          <div className="de-paint-row">
            <SelectField<Effect['type']> label={say('effectType')} value={e.type} options={options} onChange={(type) => { if (type !== e.type) change(i, newEffect(type, e)); }} />
            <IconButton label={say(e.visible ? 'hide' : 'show')} onClick={() => change(i, { ...e, visible: !e.visible })}>{e.visible ? <Eye size={14} /> : <EyeOff size={14} />}</IconButton>
            <IconButton label={say('remove')} onClick={() => { setOpen(null); set(list.filter((_, j) => j !== i)); }}><Minus size={14} /></IconButton>
          </div>
          <div className="de-effect__values">
            {isShade(e) && (
              <button type="button" className="de-chip" aria-label={say('editColor', { name: say('effects') })} aria-expanded={open?.index === i} style={{ background: e.color }}
                onClick={(ev) => setOpen(open?.index === i ? null : { index: i, anchor: ev.currentTarget })} />
            )}
            {'x' in e && (
              <>
                <NumberField label="X" icon="X" value={e.x} mixedLabel="" onChange={(x) => change(i, { ...e, x }, 'x')} />
                <NumberField label="Y" icon="Y" value={e.y} mixedLabel="" onChange={(y) => change(i, { ...e, y }, 'y')} />
              </>
            )}
            {'blur' in e && <NumberField label={say('blur')} icon={<Square size={11} />} min={0} max={500} value={e.blur} mixedLabel="" onChange={(blur) => change(i, { ...e, blur } as Effect, 'b')} />}
            {'spread' in e && boxed && <NumberField label={say('glowSpread')} icon={<Expand size={12} />} min={0} max={200} value={e.spread} mixedLabel="" onChange={(spread) => change(i, { ...e, spread }, 's')} />}
            {e.type === 'texture' && (
              <>
                <NumberField label={say('noiseAmount')} icon={<Grid3x3 size={12} />} unit="%" min={0} max={100} places={0} value={Math.round(e.amount * 100)} mixedLabel="" onChange={(v) => change(i, { ...e, amount: v / 100 }, 'a')} />
                <NumberField label={say('noiseSize')} icon={<Square size={11} />} min={1} max={16} value={e.size} mixedLabel="" onChange={(size) => change(i, { ...e, size }, 'z')} />
                <NumberField label={say('opacity')} icon="%" min={0} max={100} places={0} value={Math.round(e.opacity * 100)} mixedLabel="" onChange={(v) => change(i, { ...e, opacity: v / 100 }, 'o')} />
              </>
            )}
          </div>
          {e.type === 'texture' && <label className="de-check"><input type="checkbox" checked={e.mono} onChange={(ev) => change(i, { ...e, mono: ev.target.checked })} /><span>{say('noiseMono')}</span></label>}
          {isBlur(e) && (
            <>
              <label className="de-check"><input type="checkbox" checked={!!e.progressive} onChange={(ev) => change(i, { ...e, progressive: ev.target.checked ? { angle: 180, from: 0, to: 1 } : undefined })} /><span>{say('progressiveOn')}</span></label>
              {e.progressive && (
                <div className="de-effect__values">
                  <NumberField label={say('angle')} icon={<RotateCw size={12} />} unit="°" min={-360} max={360} value={e.progressive.angle} mixedLabel="" onChange={(angle) => change(i, { ...e, progressive: { ...e.progressive!, angle } }, 'pa')} />
                  <NumberField label={say('progressiveFrom')} icon={<Minus size={12} />} unit="%" min={0} max={100} places={0} value={Math.round(e.progressive.from * 100)} mixedLabel="" onChange={(v) => change(i, { ...e, progressive: { ...e.progressive!, from: v / 100 } }, 'pf')} />
                  <NumberField label={say('progressiveTo')} icon={<ArrowDownFromLine size={12} />} unit="%" min={0} max={100} places={0} value={Math.round(e.progressive.to * 100)} mixedLabel="" onChange={(v) => change(i, { ...e, progressive: { ...e.progressive!, to: v / 100 } }, 'pt')} />
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {open && picked && isShade(picked) && (
        <Popover anchor={open.anchor} label={say('effects')} onClose={() => setOpen(null)}>
          <ColorArea color={picked.color} opacity={picked.opacity} used={used} onChange={(color, opacity) => change(open.index, { ...(picked as ShadeEffect), color, opacity }, 'c')} />
        </Popover>
      )}
    </Section>
  );
}

import { Eye, EyeOff, FlipHorizontal, Grid2x2, Grid3x3, MoveDiagonal, RotateCcw } from 'lucide-react';
import { useStore } from 'zustand';
import { layerName } from '../actions';
import { childrenOf } from '../model/document';
import { clipBase, masksOver } from '../model/runs';
import type { DesignNode } from '../model/types';
import { IconButton, NumberField, Section, SelectField, shared } from './controls';
import type { Part } from './PropertiesPanel';

/** The mask a layer is, belongs to, or is held by. */
export function MaskSettings({ actions, nodes, say }: Part) {
  const all = useStore(actions.editor.store, (s) => s.doc.nodes);
  if (nodes.length !== 1) return null;
  const [n] = nodes;
  const siblings = childrenOf(all, n.parentId);
  const inside = n.type === 'group' ? childrenOf(all, n.id) : [];
  const mask: DesignNode | undefined = n.mask ? n : inside.find((k) => k.mask);
  const over = mask ? [] : masksOver(siblings, n.id);
  const base = n.clipBelow ? clipBase(siblings, n.id) : null;
  const patch = (change: Partial<DesignNode>) => actions.editor.edit((e) => e.patch(mask!.id, change));
  const pick = (ids: string[]) => actions.editor.select(ids);
  if (!mask && !over.length && !base) return null;
  return (
    <Section title={say('maskSection')} action={mask && (
      <IconButton label={say(mask.maskOff ? 'maskIsOff' : 'maskUse')} on={!mask.maskOff} onClick={() => patch({ maskOff: !mask.maskOff || undefined })}>
        {mask.maskOff ? <EyeOff size={14} /> : <Eye size={14} />}
      </IconButton>
    )}>
      {mask && (
        <>
          <div className="de-with-button">
            <SelectField<'alpha' | 'luminance'> label={say('maskSection')} value={mask.maskMode ?? 'alpha'}
              options={[{ value: 'alpha', label: say('maskByShape') }, { value: 'luminance', label: say('maskByLight') }]}
              onChange={(mode) => patch({ maskMode: mode === 'alpha' ? undefined : mode })} />
            <IconButton label={say('maskInvertIt')} on={!!mask.maskInvert} onClick={() => patch({ maskInvert: !mask.maskInvert || undefined })}><FlipHorizontal size={14} /></IconButton>
          </div>
          <p className="de-hint">{say(mask.maskMode === 'luminance' ? 'maskLightHint' : 'maskHint')}</p>
          <div className="de-scale-bar">
            {mask.id !== n.id && <button type="button" className="btn btn--secondary btn--sm" onClick={() => pick([mask.id])}>{say('maskEdit')}</button>}
            {mask.id !== n.id && <button type="button" className="btn btn--secondary btn--sm" onClick={() => pick(inside.filter((k) => !k.mask).map((k) => k.id))}>{say('maskContent')}</button>}
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => patch({ mask: undefined, maskMode: undefined, maskInvert: undefined, maskOff: undefined })}>{say('maskRelease')}</button>
          </div>
        </>
      )}
      {over.length > 0 && (
        <button type="button" className="de-link" onClick={() => pick(over.map((m) => m.id))}>{say('maskedBy', { name: layerName(over[0]) })}</button>
      )}
      {base && (
        <div className="de-with-button">
          <button type="button" className="de-link" onClick={() => pick([base.id])}>{say('clippedTo', { name: layerName(base) })}</button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.clipBelow()}>{say('unclip')}</button>
        </div>
      )}
    </Section>
  );
}

/** Skew by number, and the handles for corners and grids. */
export function TransformSettings({ actions, nodes, say }: Part) {
  const editing = useStore(actions.editor.store, (s) => s.editingWarp);
  const changed = nodes.some((n) => n.warp || n.skewX || n.skewY);
  const one = nodes.length === 1;
  const open = one && editing?.id === nodes[0].id ? editing.size : one ? nodes[0].warp?.cols : undefined;
  return (
    <Section title={say('transform')} action={changed && <IconButton label={say('resetTransform')} onClick={actions.resetTransform}><RotateCcw size={14} /></IconButton>}>
      <div className="de-grid">
        {(['skewX', 'skewY'] as const).map((key) => (
          <NumberField key={key} label={say(key === 'skewX' ? 'skewXIt' : 'skewYIt')} icon={key === 'skewX' ? '▱' : '⬨'} unit="°" min={-80} max={80} value={shared(nodes, (n) => n[key] ?? 0)} mixedLabel={say('mixed')}
            onChange={(v) => actions.patch({ [key]: v || undefined }, key)} />
        ))}
      </div>
      {one && (
        <div className="de-buttons">
          <div role="group" aria-label={say('transform')}>
            <IconButton label={say('distort')} on={open === 2} onClick={() => actions.editWarp(2)}><MoveDiagonal size={15} /></IconButton>
            <IconButton label={say('warpBy', { n: 3 })} on={open === 3} onClick={() => actions.editWarp(3)}><Grid2x2 size={15} /></IconButton>
            <IconButton label={say('warpBy', { n: 4 })} on={open === 4} onClick={() => actions.editWarp(4)}><Grid3x3 size={15} /></IconButton>
          </div>
        </div>
      )}
      {one && editing?.id === nodes[0].id && <p className="de-hint">{say('transformHint')}</p>}
    </Section>
  );
}

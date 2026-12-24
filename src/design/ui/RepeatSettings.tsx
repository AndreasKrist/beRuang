import { Circle, Minus, MoveRight, Plus, RotateCw } from 'lucide-react';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { worldBounds } from '../model/document';
import { containsRect } from '../model/geometry';
import { MOST_COPIES, newRepeat, repeats, shownBounds } from '../model/repeat';
import type { Rect, Repeat } from '../model/types';
import { IconButton, NumberField, Section, SelectField, shared } from './controls';
import type { Part } from './PropertiesPanel';

const grown = (r: Rect): Rect => ({ x: r.x - 0.5, y: r.y - 0.5, width: r.width + 1, height: r.height + 1 });

/** Draws a layer several times without making copies of it. */
export function RepeatSettings({ actions, nodes, say }: Part) {
  const on = nodes.every((n) => n.repeat);
  const mixed = say('mixed');
  const all = useStore(actions.editor.store, (s) => s.doc.nodes);
  /** Frames that cut off some of the copies. */
  const cut = useMemo(() => [...new Set(nodes.filter((n) => n.repeat && all[n.parentId]?.clip && !containsRect(grown(worldBounds(all, n.parentId)), shownBounds(all, n.id))).map((n) => n.parentId))], [nodes, all]);
  const set = (change: Partial<Repeat>, key?: string) => actions.setRepeat((r, n) => ({ ...(r ?? newRepeat('linear', n)), ...change }), key);
  const kind = on ? shared(nodes, (n) => n.repeat!.kind) : 'linear';
  return (
    <Section title={say('repeat')} action={(
      <IconButton label={say(on ? 'repeatRemove' : 'repeatAdd')} onClick={() => actions.setRepeat(on ? null : (r, n) => r ?? newRepeat('linear', n))}>{on ? <Minus size={14} /> : <Plus size={14} />}</IconButton>
    )}>
      {on && (
        <>
          <SelectField<'linear' | 'radial'> label={say('repeat')} value={kind} mixedLabel={mixed}
            options={[{ value: 'linear', label: say('repeatLinear') }, { value: 'radial', label: say('repeatRadial') }]}
            onChange={(next) => actions.setRepeat((r, n) => ({ ...newRepeat(next, n), count: r?.count ?? 4 }))} />
          <div className="de-grid">
            <NumberField label={say('repeatCount')} icon="#" min={1} max={MOST_COPIES} places={0} value={shared(nodes, (n) => n.repeat!.count)} mixedLabel={mixed} onChange={(count) => set({ count }, 'repeat-count')} />
            <NumberField label={say(kind === 'radial' ? 'repeatRadius' : 'repeatSpacing')} icon={kind === 'radial' ? <Circle size={12} /> : <MoveRight size={13} />} value={shared(nodes, (n) => n.repeat!.spacing)} mixedLabel={mixed} onChange={(spacing) => set({ spacing }, 'repeat-spacing')} />
            <NumberField label={say(kind === 'radial' ? 'repeatSweep' : 'repeatAngle')} icon={<RotateCw size={12} />} unit="°" min={-360} max={360} value={shared(nodes, (n) => n.repeat!.angle)} mixedLabel={mixed} onChange={(angle) => set({ angle }, 'repeat-angle')} />
          </div>
          {kind === 'radial' && (
            <label className="de-check"><input type="checkbox" checked={nodes.every((n) => n.repeat!.upright)} onChange={(e) => set({ upright: e.target.checked || undefined })} /><span>{say('repeatUpright')}</span></label>
          )}
          {cut.length > 0 && (
            <p className="de-warn" role="status">{say('repeatCut')} <button type="button" className="de-link" onClick={() => actions.editor.edit((e) => { for (const id of cut) e.patch(id, { clip: false }); })}>{say('repeatUnclip')}</button></p>
          )}
          {nodes.some(repeats) && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={actions.flattenRepeat}>{say('repeatFlatten')}</button>}
        </>
      )}
    </Section>
  );
}

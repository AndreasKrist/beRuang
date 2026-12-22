import { Circle, Minus, MoveRight, Plus, RotateCw } from 'lucide-react';
import { MOST_COPIES, newRepeat, repeats } from '../model/repeat';
import type { Repeat } from '../model/types';
import { IconButton, NumberField, Section, SelectField, shared } from './controls';
import type { Part } from './PropertiesPanel';

/** Draws a layer several times without making copies of it. */
export function RepeatSettings({ actions, nodes, say }: Part) {
  const on = nodes.every((n) => n.repeat);
  const mixed = say('mixed');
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
          {nodes.some(repeats) && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={actions.flattenRepeat}>{say('repeatFlatten')}</button>}
        </>
      )}
    </Section>
  );
}

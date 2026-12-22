import { Minus, MoveHorizontal, MoveVertical, Plus, Scissors, ShieldCheck, Square } from 'lucide-react';
import { fromUnit, NEW_PRINT, toUnit } from '../model/units';
import type { PrintSettings as Print, PrintUnit } from '../model/types';
import { IconButton, NumberField, Section, SelectField, shared } from './controls';
import type { Part } from './PropertiesPanel';

/** The real size of a frame, and lines to keep to. */
export function PrintSettings({ actions, nodes, say }: Part) {
  const on = nodes.every((n) => n.print);
  const mixed = say('mixed');
  const set = (change: Partial<Print>, key?: string) => actions.patch((n) => ({ print: { ...(n.print ?? NEW_PRINT), ...change } }), key);
  const unit = on ? shared(nodes, (n) => n.print!.unit) : 'mm';
  const name = typeof unit === 'string' && unit !== 'px' ? ` ${unit}` : '';
  const places = unit === 'mm' ? 1 : unit === 'px' ? 0 : 2;
  return (
    <Section title={say('printTitle')} action={<IconButton label={say(on ? 'printRemove' : 'printAdd')} onClick={() => actions.patch({ print: on ? undefined : NEW_PRINT })}>{on ? <Minus size={14} /> : <Plus size={14} />}</IconButton>}>
      {on && (
        <>
          <div className="de-grid">
            <SelectField<PrintUnit> label={say('printUnit')} value={unit as PrintUnit} mixedLabel={mixed} options={[{ value: 'mm', label: 'mm' }, { value: 'cm', label: 'cm' }, { value: 'in', label: say('printInch') }, { value: 'px', label: 'px' }]} onChange={(next) => set({ unit: next })} />
            <NumberField label={say('printDpi')} icon="DPI" min={36} max={1200} places={0} value={shared(nodes, (n) => n.print!.dpi)} mixedLabel={mixed} onChange={(dpi) => set({ dpi }, 'dpi')} />
            <NumberField label={say('width')} icon={<MoveHorizontal size={13} />} unit={name} min={0.1} places={places} value={shared(nodes, (n) => toUnit(n.width, n.print!))} mixedLabel={mixed} onChange={(v) => actions.resizeEach((n) => ({ width: Math.max(1, Math.round(fromUnit(v, n.print!) * 100) / 100) }))} />
            <NumberField label={say('height')} icon={<MoveVertical size={13} />} unit={name} min={0.1} places={places} value={shared(nodes, (n) => toUnit(n.height, n.print!))} mixedLabel={mixed} onChange={(v) => actions.resizeEach((n) => ({ height: Math.max(1, Math.round(fromUnit(v, n.print!) * 100) / 100) }))} />
            <NumberField label={say('printMargin')} icon={<Square size={12} />} unit={name} min={0} places={places} value={shared(nodes, (n) => toUnit(n.print!.margin ?? 0, n.print!))} mixedLabel={mixed} onChange={(v) => actions.patch((n) => ({ print: { ...n.print!, margin: v ? fromUnit(v, n.print!) : undefined } }), 'print-margin')} />
            <NumberField label={say('printSafe')} icon={<ShieldCheck size={12} />} unit={name} min={0} places={places} value={shared(nodes, (n) => toUnit(n.print!.safe ?? 0, n.print!))} mixedLabel={mixed} onChange={(v) => actions.patch((n) => ({ print: { ...n.print!, safe: v ? fromUnit(v, n.print!) : undefined } }), 'print-safe')} />
            <NumberField label={say('printBleed')} icon={<Scissors size={12} />} unit=" mm" min={0} max={50} places={1} value={shared(nodes, (n) => n.print!.bleed ?? 0)} mixedLabel={mixed} onChange={(v) => set({ bleed: v || undefined }, 'print-bleed')} />
          </div>
          <p className="de-hint">{say('printHint')}</p>
        </>
      )}
    </Section>
  );
}

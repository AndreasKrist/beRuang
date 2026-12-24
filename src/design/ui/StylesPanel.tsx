import React, { Fragment, useState } from 'react';
import { Minus, Pencil, Plus, SlidersHorizontal, Unlink } from 'lucide-react';
import { useStore } from 'zustand';
import { layerName, type Actions } from '../actions';
import { addComponentProp, componentAbove, instanceTargetForProp, removeComponentProp, setInstanceProp } from '../model/components';
import { childrenOf } from '../model/document';
import {
  addColor, addMode, addTextStyle, colorIn, firstMode, lookOf, looseOf, patchColor, patchTextStyle, removeColor, removeMode, removeTextStyle, renameMode, sorted,
} from '../model/styles';
import type { DesignNode, LooseLook, SolidPaint } from '../model/types';
import {
  addProperty, findVariant, propertiesOf, removeProperty, renameProperty, setOf, setVariantValue, swapInstance,
} from '../model/variants';
import { useSay, shownName } from '../strings';
import { EditableName, IconButton, Menu, MIXED, Popover, Section, SelectField, shared } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';

/** A name nothing in the list has yet: "Color", "Color 2"… */
const fresh = (base: string, taken: string[]): string => {
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
};

/** The file's named colors and text styles, shown while nothing is selected. */
export function FileStyles({ actions }: { actions: Actions }) {
  const say = useSay();
  const { editor } = actions;
  const styles = useStore(editor.store, (s) => s.doc.styles);
  const used = useUsedColors(editor);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: string; anchor: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const modes = sorted(styles.modes);
  const colors = sorted(styles.colors);
  // "Mobile / Title" is the style Title in the group Mobile. Groups come after the styles without one.
  const groupOf = (name: string) => /^(.+?)\s*\/\s*\S/.exec(name)?.[1] ?? '';
  const texts = sorted(styles.texts).sort((a, b) => groupOf(a.name).localeCompare(groupOf(b.name)));
  const name = (id: string, value: string, save: (name: string) => void) => (
    <EditableName value={shownName(value)} label={say('rename')} editing={renaming === id} onEditing={(on) => setRenaming(on ? id : null)} onSave={save} />
  );
  const [parts, setParts] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const text = parts && styles.texts[parts.id];
  const current = open && styles.colors[open.id];
  return (
    <>
      <Section title={say('colorStyles')} action={(
        <IconButton label={say('addColorStyle')} onClick={() => {
          let id = '';
          editor.edit((e) => { id = addColor(e, fresh(say('color'), colors.map((c) => c.name)), '#2653F5'); });
          setRenaming(id);
        }}><Plus size={15} /></IconButton>
      )}>
        {colors.length > 0 && (
          <div className="de-modes">
            {modes.length > 1 && modes.map((m) => (
              <span key={m.id} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: m.id }); }}>
                {name(m.id, m.name, (next) => editor.edit((e) => renameMode(e, m.id, next)))}
              </span>
            ))}
            <IconButton label={say('addMode')} disabled={modes.length >= 4} onClick={() => {
              let id = '';
              editor.edit((e) => { id = addMode(e, fresh(modes.length === 1 ? 'Dark' : say('mode'), modes.map((m) => m.name))); });
              setRenaming(id);
            }}><Plus size={13} /></IconButton>
          </div>
        )}
        {colors.map((c) => (
          <div key={c.id} className="de-style-row" data-modes={modes.length > 1 || undefined}>
            {modes.map((m) => (
              <button key={m.id} type="button" className="de-chip" aria-label={`${c.name}, ${m.name}`} title={`${c.name}, ${m.name}`}
                aria-expanded={open?.id === c.id && open.mode === m.id} style={{ background: colorIn(styles, c, m.id) }}
                onClick={(e) => setOpen(open?.id === c.id && open.mode === m.id ? null : { id: c.id, mode: m.id, anchor: e.currentTarget })} />
            ))}
            {name(c.id, c.name, (next) => editor.edit((e) => { patchColor(e, c.id, { name: next }); }))}
            <IconButton label={say('removeNamed', { name: c.name })} onClick={() => { setOpen(null); editor.edit((e) => removeColor(e, c.id)); }}><Minus size={14} /></IconButton>
          </div>
        ))}
      </Section>
      {texts.length > 0 && (
        <Section title={say('textStyles')}>
          {texts.map((t, i) => (
            <Fragment key={t.id}>
            {groupOf(t.name) && groupOf(t.name) !== groupOf(texts[i - 1]?.name ?? '') && <h4 className="de-style-group">{groupOf(t.name)}</h4>}
            <div className="de-style-row">
              {name(t.id, t.name, (next) => editor.edit((e) => patchTextStyle(e, t.id, { name: next })))}
              <small>{t.look.fontFamily} {t.look.fontSize}</small>
              <IconButton label={say('styleOptions', { name: t.name })} aria-expanded={parts?.id === t.id} onClick={(e) => setParts(parts?.id === t.id ? null : { id: t.id, anchor: e.currentTarget })}><SlidersHorizontal size={13} /></IconButton>
              <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeTextStyle(e, t.id))}><Minus size={14} /></IconButton>
            </div>
            </Fragment>
          ))}
        </Section>
      )}
      {parts && text && (
        <Popover anchor={parts.anchor} label={text.name} onClose={() => setParts(null)}>
          <StyleParts bound={{ fontWeight: !looseOf(text).includes('fontWeight'), letterSpacing: !looseOf(text).includes('letterSpacing') }}
            onChange={(next) => editor.edit((e) => patchTextStyle(e, text.id, { loose: (['fontWeight', 'letterSpacing'] as const).filter((k) => !next[k]) }))} />
        </Popover>
      )}
      {open && current && (
        <Popover anchor={open.anchor} label={current.name} onClose={() => setOpen(null)}>
          <ColorArea key={`${open.id}${open.mode}`} color={colorIn(styles, current, open.mode)} opacity={1} used={used} solidOnly
            onChange={(value) => editor.edit((e) => { patchColor(e, open.id, { mode: open.mode, value }); }, `style:${open.id}${open.mode}`)} />
        </Popover>
      )}
      {menu && (
        <Menu x={menu.x} y={menu.y} label={say('mode')} onClose={() => setMenu(null)} items={[
          { label: say('rename'), run: () => setRenaming(menu.id) },
          { label: say('delete'), danger: true, disabled: modes.length < 2, run: () => editor.edit((e) => removeMode(e, menu.id)) },
        ]} />
      )}
    </>
  );
}

/** Named colors to pick for one fill, and a way to name the current one. */
export function ColorStylePicker({ actions, paint, onChange }: { actions: Actions; paint: SolidPaint; onChange: (p: SolidPaint) => void }) {
  const say = useSay();
  const { editor } = actions;
  const styles = useStore(editor.store, (s) => s.doc.styles);
  const colors = sorted(styles.colors);
  return (
    <div className="de-used">
      <header className="de-used__head">
        <span>{say('colorStyles')}</span>
        {!paint.style && (
          <IconButton label={say('saveColorStyle')} onClick={() => {
            let id = '';
            editor.edit((e) => { id = addColor(e, fresh(paint.color, colors.map((c) => c.name)), paint.color); }, 'name-color');
            onChange({ ...paint, style: id });
          }}><Plus size={14} /></IconButton>
        )}
      </header>
      {colors.length > 0 && (
        <div>
          {colors.map((c) => (
            <button key={c.id} type="button" className="de-chip" aria-label={c.name} title={c.name} aria-pressed={paint.style === c.id}
              style={{ background: colorIn(styles, c, firstMode(styles)) }} onClick={() => onChange({ ...paint, style: c.id })} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The name of a linked color in a fill row, with a button to let go of it. */
export function LinkedColor({ actions, paint, onUnlink }: { actions: Actions; paint: SolidPaint; onUnlink: () => void }) {
  const say = useSay();
  const name = useStore(actions.editor.store, (s) => s.doc.styles.colors[paint.style!]?.name);
  return (
    <span className="de-linked">
      <span title={name}>{name}</span>
      <IconButton label={say('unlink')} onClick={onUnlink}><Unlink size={12} /></IconButton>
    </span>
  );
}

const NONE = '-';

export function TextStylePicker({ actions, nodes }: { actions: Actions; nodes: DesignNode[] }) {
  const say = useSay();
  const { editor } = actions;
  const texts = useStore(editor.store, (s) => s.doc.styles.texts);
  const list = sorted(texts);
  const value = shared(nodes, (n) => n.textStyleId ?? NONE);
  const linked = value === MIXED || value === NONE ? null : texts[value];
  const [naming, setNaming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const opened = naming === nodes[0].id && nodes.length === 1;
  return (
    <>
      <div className="de-with-button">
        {linked && renaming ? (
          <EditableName value={linked.name} label={say('renameStyle')} editing onEditing={setRenaming} onSave={(name) => editor.edit((e) => patchTextStyle(e, linked.id, { name }))} />
        ) : list.length > 0 && (
          <SelectField label={say('textStyle')} value={value} mixedLabel={say('mixed')}
            options={[{ value: NONE, label: say('noTextStyle') }, ...list.map((t) => ({ value: t.id, label: t.name }))]}
            onChange={(id) => actions.patch({ textStyleId: id === NONE ? undefined : id })} />
        )}
        {linked && !renaming && <IconButton label={say('renameStyle')} onClick={() => setRenaming(true)}><Pencil size={14} /></IconButton>}
        {nodes.length === 1 && value === NONE && !opened && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setNaming(nodes[0].id)}>{say('saveTextStyle')}</button>
        )}
      </div>
      {opened && <NewTextStyle actions={actions} node={nodes[0]} taken={list.map((t) => t.name)} onDone={() => setNaming(null)} />}
    </>
  );
}

/** What a style is called by its size, until somebody says what it is for. */
const styleIdea = (n: DesignNode, say: ReturnType<typeof useSay>): string => {
  const { fontSize } = n.textStyle!;
  return say(fontSize >= 56 ? 'styleDisplay' : fontSize >= 28 ? 'styleHeading' : fontSize >= 20 ? 'styleTitle' : fontSize >= 14 ? 'styleBody' : 'styleCaption');
};

/** Asks for a name, and for what the style decides about a text. */
function NewTextStyle({ actions, node, taken, onDone }: { actions: Actions; node: DesignNode; taken: string[]; onDone: () => void }) {
  const say = useSay();
  const [name, setName] = useState(() => fresh(styleIdea(node, say), taken));
  const [bound, setBound] = useState<Record<LooseLook, boolean>>({ fontWeight: true, letterSpacing: node.textStyle!.letterSpacing !== 0 });
  const save = () => {
    const called = name.trim().slice(0, 80);
    if (!called) return;
    actions.editor.edit((e) => {
      const id = addTextStyle(e, fresh(called, taken), lookOf(node), (['fontWeight', 'letterSpacing'] as const).filter((k) => !bound[k]));
      e.patch(node.id, { textStyleId: id });
    });
    onDone();
  };
  return (
    <form className="de-new-style" aria-label={say('saveTextStyle')} onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } }}>
      <input className="de-hex" type="text" autoFocus aria-label={say('styleName')} placeholder={say('styleName')} maxLength={80} value={name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} />
      <StyleParts bound={bound} onChange={setBound} />
      <div className="de-grid">
        <button type="submit" className="btn btn--primary btn--sm" disabled={!name.trim()}>{say('saveStyle')}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onDone}>{say('cancel')}</button>
      </div>
    </form>
  );
}

function StyleParts({ bound, onChange }: { bound: Record<LooseLook, boolean>; onChange: (next: Record<LooseLook, boolean>) => void }) {
  const say = useSay();
  return (
    <fieldset className="de-style-parts">
      <legend>{say('styleSets')}</legend>
      {(['fontWeight', 'letterSpacing'] as const).map((k) => (
        <label key={k} className="de-check"><input type="checkbox" checked={bound[k]} onChange={(e) => onChange({ ...bound, [k]: e.target.checked })} />{say(k === 'fontWeight' ? 'weight' : 'letterSpacing')}</label>
      ))}
    </fieldset>
  );
}

/** Which version an instance shows, or which version a component is. */
export function VariantSettings({ actions }: { actions: Actions }) {
  const say = useSay();
  const { editor } = actions;
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const selection = useStore(editor.store, (s) => s.selection);
  const [renaming, setRenaming] = useState<string | null>(null);
  const picked = selection.map((id) => nodes[id]).filter(Boolean);
  if (!picked.length) return null;
  const [first] = picked;

  if (picked.every((n) => n.instanceOf && !n.source)) {
    const main = shared(picked, (n) => n.instanceOf!);
    const mains = Object.values(nodes).filter((n) => n.component && !picked.some((p) => componentAbove(nodes, p.id) === n.id));
    const set = main === MIXED ? null : setOf(nodes, main);
    const label = (n: DesignNode) => (setOf(nodes, n.id) ? `${nodes[n.parentId].name}: ${Object.values(n.variant ?? {}).join(', ')}` : n.name);
    const swap = (to: string | null) => { if (to) editor.edit((e) => picked.forEach((p) => swapInstance(e, p.id, to))); };
    const exposedProps = picked.length === 1 && main !== MIXED ? (nodes[main]?.componentProps ?? []) : [];
    return (
      <Section title={say('component')}>
        {mains.length > 1 && (
          <SelectField label={say('swap')} value={main} mixedLabel={say('mixed')} onChange={swap}
            options={mains.map((n) => ({ value: n.id, label: label(n) })).sort((a, b) => a.label.localeCompare(b.label))} />
        )}
        {set && main !== MIXED && propertiesOf(nodes, set).map(({ name, values }) => (
          <label key={name} className="de-prop">
            <span title={name}>{name}</span>
            <SelectField label={name} value={nodes[main].variant?.[name] ?? ''} options={values.map((v) => ({ value: v, label: v }))} onChange={(v) => swap(findVariant(nodes, main, name, v))} />
          </label>
        ))}
        {exposedProps.map((prop) => {
          const target = instanceTargetForProp(nodes, picked[0].id, prop.targetNodeId);
          if (!target) return null;
          if (prop.kind === 'boolean') {
            return (
              <label key={prop.id} className="de-check">
                <input
                  type="checkbox"
                  checked={target.visible}
                  onChange={(e) => editor.edit((ed) => setInstanceProp(ed, picked[0].id, prop.id, e.target.checked))}
                />
                <span>{prop.name}</span>
              </label>
            );
          }
          return (
            <label key={prop.id} className="de-prop">
              <span title={prop.name}>{prop.name}</span>
              <VariantValue
                key={`${picked[0].id}:${prop.id}:${target.text ?? ''}`}
                name={prop.name}
                value={target.text ?? ''}
                onSave={(v) => editor.edit((ed) => setInstanceProp(ed, picked[0].id, prop.id, v))}
              />
            </label>
          );
        })}
      </Section>
    );
  }

  if (picked.length > 1) return null;
  const setId = first.variantSet ? first.id : setOf(nodes, first.id);
  const compPropsSection = first.component ? (
    <ComponentPropsEditor actions={actions} main={first} />
  ) : null;
  if (!setId) return compPropsSection;
  const props = propertiesOf(nodes, setId);
  const twin = !first.variantSet && childrenOf(nodes, setId).some((v) => v.id !== first.id && JSON.stringify(v.variant) === JSON.stringify(first.variant));
  return (
    <>
      <Section title={say('variants')} action={(
        <IconButton label={say('addProperty')} onClick={() => {
          const name = fresh(say('property'), props.map((p) => p.name));
          editor.edit((e) => addProperty(e, setId, name, 'Default'));
          setRenaming(name);
        }}><Plus size={15} /></IconButton>
      )}>
        {props.map(({ name, values }) => (
          <div key={name} className="de-prop">
            <EditableName value={name} label={say('property')} editing={renaming === name} onEditing={(on) => setRenaming(on ? name : null)}
              onSave={(next) => editor.edit((e) => renameProperty(e, setId, name, next))} />
            {first.variantSet ? <small title={values.join(', ')}>{values.join(', ')}</small> : (
              <VariantValue key={`${first.id}${first.variant?.[name]}`} name={name} value={first.variant?.[name] ?? ''} onSave={(v) => editor.edit((e) => setVariantValue(e, first.id, name, v))} />
            )}
            <IconButton label={say('removeNamed', { name })} disabled={props.length < 2} onClick={() => editor.edit((e) => removeProperty(e, setId, name))}><Minus size={14} /></IconButton>
          </div>
        ))}
        {twin && <p className="de-hint">{say('sameVariant')}</p>}
      </Section>
      {compPropsSection}
    </>
  );
}

/** Lets a designer expose child text or show/hide toggles as top-level Component Properties. */
function ComponentPropsEditor({ actions, main }: { actions: Actions; main: DesignNode }) {
  const say = useSay();
  const { editor } = actions;
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const kids = childrenOf(nodes, main.id);
  const defs = main.componentProps ?? [];
  const textKids = kids.filter((k) => k.type === 'text' && !defs.some((d) => d.kind === 'text' && d.targetNodeId === k.id));
  const boolKids = kids.filter((k) => !defs.some((d) => d.kind === 'boolean' && d.targetNodeId === k.id));
  if (!defs.length && !kids.length) return null;
  return (
    <Section title={say('componentProps')}>
      {defs.map((d) => (
        <div key={d.id} className="de-style-row">
          <span className="de-name" title={shownName(d.name)}>{shownName(d.name)}</span>
          <small>{d.kind === 'text' ? 'Aa' : '✓'}</small>
          <IconButton label={say('removeNamed', { name: d.name })} onClick={() => editor.edit((e) => removeComponentProp(e, main.id, d.id))}>
            <Minus size={14} />
          </IconButton>
        </div>
      ))}
      <div className="de-grid">
        {textKids.length > 0 && (
          <SelectField
            label={say('exposeTextProp')}
            value=""
            options={[{ value: '', label: `+ ${say('exposeTextProp')}` }, ...textKids.map((k) => ({ value: k.id, label: layerName(k) }))]}
            onChange={(id) => {
              if (!id || !nodes[id]) return;
              editor.edit((e) => { addComponentProp(e, main.id, nodes[id].name, 'text', id); });
            }}
          />
        )}
        {boolKids.length > 0 && (
          <SelectField
            label={say('exposeBoolProp')}
            value=""
            options={[{ value: '', label: `+ ${say('exposeBoolProp')}` }, ...boolKids.map((k) => ({ value: k.id, label: shownName(`Show ${k.name}`) }))]}
            onChange={(id) => {
              if (!id || !nodes[id]) return;
              editor.edit((e) => { addComponentProp(e, main.id, `Show ${nodes[id].name}`, 'boolean', id); });
            }}
          />
        )}
      </div>
    </Section>
  );
}

function VariantValue({ name, value, onSave }: { name: string; value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const save = () => { const next = draft.trim().slice(0, 60); if (next && next !== value) onSave(next); else setDraft(value); };
  return (
    <input className="de-hex" type="text" aria-label={name} autoComplete="off" value={draft} maxLength={60}
      onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
  );
}

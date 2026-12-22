import React, { useMemo } from 'react';
import { Minus, Play, Plus } from 'lucide-react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import { addInteraction, patchInteraction, removeInteraction, screenFramesOf } from '../model/prototype';
import type { InteractionAction, InteractionTrigger, TransitionKind } from '../model/types';
import { useSay, shownName } from '../strings';
import { IconButton, Section, SelectField } from './controls';

export type PreviewDevice = 'none' | 'phone' | 'tablet' | 'desktop';

interface Props {
  actions: Actions;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  onPlay: () => void;
}

export function PrototypePanel({ actions, device, onDevice, onPlay }: Props) {
  const say = useSay();
  const { editor } = actions;
  const doc = useStore(editor.store, (s) => s.doc);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const selection = useStore(editor.store, (s) => s.selection);

  const screens = useMemo(() => screenFramesOf(doc, pageId), [doc, pageId]);
  const node = selection.length === 1 ? doc.nodes[selection[0]] : null;
  const interactions = node?.interactions ?? [];

  const handleAdd = () => {
    if (!node) return;
    const defaultTarget = screens.find((s) => s.id !== node.id && s.id !== node.parentId)?.id ?? screens[0]?.id;
    editor.edit((e) => {
      addInteraction(e, node.id, { trigger: 'click', action: 'navigate', targetFrameId: defaultTarget, transition: 'dissolve' });
    });
  };

  return (
    <div className="de-props de-proto">
      <h2 className="de-props__title">{say('protoMode')}</h2>

      <Section title={say('protoPreview')}>
        <SelectField<PreviewDevice>
          label={say('protoDevice')}
          value={device}
          onChange={onDevice}
          options={[
            { value: 'none', label: say('deviceNone') },
            { value: 'phone', label: say('presetPhone') },
            { value: 'tablet', label: say('presetTablet') },
            { value: 'desktop', label: say('presetDesktop') },
          ]}
        />
        <button
          type="button"
          className="btn btn--primary btn--sm btn--full"
          disabled={screens.length === 0}
          onClick={onPlay}
        >
          <Play size={14} />
          <span>{say('protoPlay')}</span>
        </button>
        {screens.length === 0 && <p className="de-hint">{say('protoNoFrames')}</p>}
      </Section>

      {node ? (
        <Section
          title={say('protoInteractions')}
          action={<IconButton label={say('protoAdd')} onClick={handleAdd}><Plus size={15} /></IconButton>}
        >
          <p className="de-hint">{say('protoDragHint')}</p>
          {interactions.map((item) => (
            <div key={item.id} className="de-proto-card">
              <div className="de-proto-card__row">
                <SelectField<InteractionTrigger>
                  label={say('protoTrigger')}
                  value={item.trigger}
                  onChange={(trigger) => editor.edit((e) => patchInteraction(e, node.id, item.id, { trigger }))}
                  options={[
                    { value: 'click', label: say('protoOnClick') },
                    { value: 'hover', label: say('protoOnHover') },
                  ]}
                />
                <IconButton label={say('remove')} onClick={() => editor.edit((e) => removeInteraction(e, node.id, item.id))}>
                  <Minus size={14} />
                </IconButton>
              </div>
              <SelectField<InteractionAction>
                label={say('protoAction')}
                value={item.action}
                onChange={(action) => editor.edit((e) => patchInteraction(e, node.id, item.id, { action }))}
                options={[
                  { value: 'navigate', label: say('protoNavigate') },
                  { value: 'overlay', label: say('protoOverlay') },
                  { value: 'back', label: say('protoBack') },
                ]}
              />
              {item.action !== 'back' && (
                <SelectField
                  label={say('protoTarget')}
                  value={item.targetFrameId ?? ''}
                  onChange={(targetFrameId) => editor.edit((e) => patchInteraction(e, node.id, item.id, { targetFrameId: targetFrameId || undefined }))}
                  options={[
                    { value: '', label: '—' },
                    ...screens.map((s) => ({ value: s.id, label: shownName(s.name) })),
                  ]}
                />
              )}
              <SelectField<TransitionKind>
                label={say('protoTransition')}
                value={item.transition}
                onChange={(transition) => editor.edit((e) => patchInteraction(e, node.id, item.id, { transition }))}
                options={[
                  { value: 'instant', label: say('transInstant') },
                  { value: 'dissolve', label: say('transDissolve') },
                  { value: 'slide-left', label: say('transSlideLeft') },
                  { value: 'slide-right', label: say('transSlideRight') },
                  { value: 'slide-up', label: say('transSlideUp') },
                ]}
              />
            </div>
          ))}
        </Section>
      ) : (
        <p className="de-hint de-inspect__empty">{say('protoSelectHint')}</p>
      )}
    </div>
  );
}

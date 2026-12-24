import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter, AlignCenterHorizontal, AlignLeft, AlignRight, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignHorizontalSpaceBetween, AlignStartHorizontal,
  AlignStartVertical, AlignVerticalSpaceAround, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowLeftToLine, ArrowRight, ArrowRightToLine, ArrowUpToLine, Baseline, CheckSquare, Columns3, ExternalLink, Eye, EyeOff, FileText, FlipHorizontal2, FlipVertical2, FoldVertical,
  Italic, LayoutGrid, Minus, MoveHorizontal, MoveVertical, Plus, Proportions, RotateCw, Scaling, RotateCwSquare, Scan, Spline, Square, SquareDashed, Strikethrough, Trash2, Triangle, Type, Underline, WrapText,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { layerName, type Actions } from '../actions';
import type { Editor } from '../editorStore';
import { findFont, hasItalic } from '../engine/fonts';
import { hasPhoto, isWaiting } from '../model/photos';
import { tableAbove } from '../model/table';
import type { TraceKind } from '../model/trace';
import { dressIcon, iconPaint } from '../model/iconLayer';
import { ICON_SETS, type IconSet } from '../model/icons';
import { EffectsPanel } from './EffectsPanel';
import { PrintSettings } from './PrintSettings';
import { RepeatSettings } from './RepeatSettings';
import { SizePicker } from './SizePicker';

const DataSettings = lazy(() => import('./DataSettings'));
const TraceSettings = lazy(() => import('./TraceSettings').then((m) => ({ default: m.TraceSettings })));
import { ParagraphControls, TextEffectControls } from './TextExtras';
import { FontPicker } from './FontPicker';
import { MaskSettings, TransformSettings } from './MaskAndTransform';
import { TypeFeatures } from './TypeFeatures';
import type { CustomFontRecord } from '../model/customFonts';
import type { WorkspaceLinksApi } from './LayerLinksOverlay';
import { isInFlow, setSize, setBooleanOp, withPoints } from '../model/commands';
import { canMarkSlot, isInstanceSlot, slotsInInstance, isInsideInstance } from '../model/components';
import { ancestorsOf, newId, pageOf, placeLocalBox } from '../model/document';
import { pathOf } from '../model/place';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { imageOf } from '../model/crop';
import { ownFills } from '../model/network';
import { isTextPathTarget } from '../model/textPath';
import { localMatrix, round, transformRect } from '../model/geometry';
import { isRunKey, looksIn, piecesOf, styleWith, withoutKeys } from '../model/richText';
import { textContrast, type TextContrast } from '../model/backdrop';
import { addShadowToken, booleanIn, looseOf, booleanTokens, firstMode, numberTokens, resolveNumberToken, shadowTokens, sorted } from '../model/styles';
import { applyLook, pickedRange } from './TextBox';
import { inspectNode } from '../model/tokenExport';
import type { AutoLayout, BlendMode, BooleanOp, ColumnGrid, DesignNode, Effect, HConstraint, Paint, Sizing, SolidPaint, StrokeAlign, StrokeCap, StrokeJoin, TextCase, TextStyle, VConstraint } from '../model/types';
import type { Tool } from '../editorStore';
import { useSay, type Say, type StringKey, shownName } from '../strings';
import { focusCanvas, IconButton, MIXED, NumberField, Popover, readNumber, Section, SelectField, shared, type Maybe } from './controls';
import { ColorStylePicker, FileStyles, LinkedColor, TextStylePicker, VariantSettings } from './StylesPanel';
import { ColorArea, ColorRow, HexField, newSolid, paintBackground, PaintEditor, useUsedColors } from './PaintEditor';

interface Props {
  actions: Actions;
  onPickImage: (use: (imageId: string) => void) => void;
  /** Opens the library to pick another photo or icon for what is selected. */
  onReplaceFrom?: (kind: 'photo' | 'icon') => void;
  customFonts?: CustomFontRecord[];
  onUploadFont?: (file: File) => Promise<string | null>;
  onDeleteFont?: (id: string) => Promise<void>;
  workspaceLinks?: WorkspaceLinksApi;
  onNotice?: (message: string) => void;
  /** Turns the picture of a layer into shapes. */
  onTrace?: (id: string, kind: TraceKind, colors: number) => Promise<boolean>;
  children?: React.ReactNode;
}

export function PropertiesPanel({ actions, onPickImage, onReplaceFrom, onTrace, customFonts, onUploadFont, onDeleteFont, workspaceLinks, onNotice, children }: Props) {
  const say = useSay();
  const { editor } = actions;
  const nodeMap = useStore(editor.store, (s) => s.doc.nodes);
  const selection = useStore(editor.store, (s) => s.selection);
  const tool = useStore(editor.store, (s) => s.tool);
  const brushWidth = useStore(editor.store, (s) => s.brushWidth);
  const bucketColor = useStore(editor.store, (s) => s.bucketColor);
  const nodes = useMemo(() => selection.map((id) => nodeMap[id]).filter(Boolean), [nodeMap, selection]);

  // These tools show their own settings instead of those of a layer.
  const drawing = tool === 'brush' || tool === 'eraser' || tool === 'shape-builder' || tool === 'knife' || tool === 'scissors' || tool === 'bucket';
  if (tool === 'frame' || drawing || !nodes.length) {
    return (
      <div className="de-props">
        {tool === 'brush' && (
          <Section title={say('brush')}>
            <label className="de-range">
              <span>{say('brushSize')} ({brushWidth}px)</span>
              <input type="range" min={2} max={64} step={1} value={brushWidth} onChange={(e) => editor.set({ brushWidth: Number(e.target.value) })} />
            </label>
            <p className="de-hint">{say('brushHint')}</p>
          </Section>
        )}
        {tool === 'eraser' && (
          <Section title={say('eraser')}>
            <label className="de-range">
              <span>{say('eraserSize')} ({brushWidth}px)</span>
              <input type="range" min={2} max={64} step={1} value={brushWidth} onChange={(e) => editor.set({ brushWidth: Number(e.target.value) })} />
            </label>
            <p className="de-hint">{say('eraserHint')}</p>
          </Section>
        )}
        {TOOL_HINTS[tool] && <Section title={say(tool as 'lasso')}><p className="de-hint">{say(TOOL_HINTS[tool]!)}</p></Section>}
        {tool === 'bucket' && (
          <Section title={say('bucket')}>
            <ColorRow editor={editor} label={say('bucketColor')} color={bucketColor} onChange={(c) => editor.set({ bucketColor: c })} />
            <p className="de-hint">{say('bucketHint')}</p>
          </Section>
        )}
        {tool === 'shape-builder' && (
          <Section title={say('shape-builder')}>
            <p className="de-hint">{say('shapeBuilderHint')}</p>
          </Section>
        )}
        {!nodes.length && !drawing && <PageSettings actions={actions} />}
        {tool !== 'frame' && !drawing && <FileStyles actions={actions} />}
        {(tool === 'frame' || (!nodes.length && !drawing)) && (
          <Section title={say('framePresets')}>
            <SizePicker folded onPick={(name, w, h, print) => { actions.addFrame(name, w, h, print); focusCanvas(); }} />
          </Section>
        )}
      </div>
    );
  }
  const title = nodes.length > 1 ? say('selected', { count: nodes.length }) : say(nodeKind(nodes[0]));
  const all = (test: (n: DesignNode) => boolean) => nodes.every(test);
  return (
    <div className="de-props">
      <h2 className="de-props__title">{title}</h2>
      <ComponentRow actions={actions} say={say} />
      <SlotSettings actions={actions} nodes={nodes} say={say} />
      <BooleanSettings actions={actions} nodes={nodes} say={say} />
      <VectorPathSettings actions={actions} nodes={nodes} say={say} onNotice={onNotice ?? (() => {})} />
      {nodes.length === 1 && !isInsideInstance(nodeMap, nodes[0].id) && (nodes[0].chart || nodes[0].qr || tableAbove(nodeMap, nodes[0].id)) && <Suspense fallback={null}><DataSettings actions={actions} node={nodes[0]} say={say} /></Suspense>}
      <OverrideChips actions={actions} nodes={nodes} say={say} />
      <VariantSettings actions={actions} />
      {actions.isIcon && <IconSettings actions={actions} nodes={nodes} say={say} onSwap={onReplaceFrom && (() => onReplaceFrom('icon'))} />}
      {actions.canCombine && (
        <div className="de-align" role="group" aria-label={say('combine')}>
          <IconButton label={say('union')} hint="Alt+Shift+U" onClick={() => actions.combineShapes('union')}><CombineIcon op="union" /></IconButton>
          <IconButton label={say('subtract')} hint="Alt+Shift+S" onClick={() => actions.combineShapes('subtract')}><CombineIcon op="subtract" /></IconButton>
          <IconButton label={say('intersect')} hint="Alt+Shift+I" onClick={() => actions.combineShapes('intersect')}><CombineIcon op="intersect" /></IconButton>
          <IconButton label={say('exclude')} hint="Alt+Shift+E" onClick={() => actions.combineShapes('exclude')}><CombineIcon op="exclude" /></IconButton>
        </div>
      )}
      <AlignRow actions={actions} count={nodes.length} inFrame={!!nodeMap[nodes[0].parentId]} say={say} />
      {tool === 'scale' && (
        <Section title={say('scaleBy')}>
          <div className="de-scale-bar">
            {[0.5, 0.75, 1.25, 1.5, 2].map((factor) => (
              <button key={factor} type="button" className="btn btn--secondary btn--sm" onClick={() => actions.scaleBy(factor)}>
                {factor}×
              </button>
            ))}
          </div>
          <NumberField label={say('scalePercent')} icon={<Scaling size={13} />} unit="%" min={5} max={2000} value={100} mixedLabel="" onChange={(v) => actions.scaleBy(v / 100)} />
          <p className="de-hint">{say('scaleHint')}</p>
        </Section>
      )}
      <Layout
        actions={actions} nodes={nodes} say={say}
        inFrame={all((n) => nodeMap[n.parentId]?.type === 'frame' && !isInFlow(nodeMap, n.id))}
        flows={all((n) => isInFlow(nodeMap, n.id))} inLayout={all((n) => !!nodeMap[n.parentId]?.layout)}
      />
      {all((n) => n.type === 'frame') && <AutoLayoutSettings actions={actions} nodes={nodes} say={say} />}
      {all((n) => n.type === 'frame') && <FrameExtras actions={actions} nodes={nodes} say={say} />}
      {all((n) => n.type === 'text') && (
        <TextSettings actions={actions} nodes={nodes} say={say} customFonts={customFonts} onUploadFont={onUploadFont} onDeleteFont={onDeleteFont} />
      )}
      <MaskSettings actions={actions} nodes={nodes} say={say} />
      {all((n) => n.type !== 'line') && <TransformSettings actions={actions} nodes={nodes} say={say} />}
      {all((n) => !isInsideInstance(nodeMap, n.id)) && <RepeatSettings actions={actions} nodes={nodes} say={say} />}
      {all(isWaiting) && (
        <Section title={say('image')}>
          <p className="de-hint">{say('placeholderHint')}</p>
          <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => onPickImage((imageId) => actions.fillWithImage(nodes.map((n) => n.id), imageId))}>{say('choosePhoto')}</button>
          {onReplaceFrom && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => onReplaceFrom('photo')}>{say('fromPhotos')}</button>}
        </Section>
      )}
      <Appearance actions={actions} nodes={nodes} say={say} />
      {all((n) => n.type === 'text') && <Section title={say('textEffects')}><TextEffectControls actions={actions} nodes={nodes} say={say} /></Section>}
      {all((n) => (n.type !== 'group' || Boolean(n.booleanOp)) && n.type !== 'line') && (
        <Paints actions={actions} nodes={nodes} field="fills" title={say('fill')} add={say('addFill')} say={say} onPickImage={onPickImage} onReplaceFrom={onReplaceFrom} />
      )}
      {all((n) => n.type !== 'group' || Boolean(n.booleanOp)) && (
        <Paints actions={actions} nodes={nodes} field="strokes" title={say('stroke')} add={say('addStroke')} say={say} onPickImage={onPickImage}>
          <StrokeSettings actions={actions} nodes={nodes} say={say} />
        </Paints>
      )}
      <EffectsPanel actions={actions} nodes={nodes} say={say} />
      {onTrace && nodes.length === 1 && hasPhoto(nodes[0]) && nodes[0].type !== 'text' && !isInsideInstance(nodeMap, nodes[0].id) && <Suspense fallback={null}><TraceSettings nodes={nodes} say={say} onTrace={onTrace} /></Suspense>}
      {workspaceLinks && nodes.length === 1 && (
        <LayerLinksSection node={nodes[0]} workspaceLinks={workspaceLinks} say={say} />
      )}
      {children}
    </div>
  );
}

function LayerLinksSection({ node, workspaceLinks, say }: { node: DesignNode; workspaceLinks: WorkspaceLinksApi; say: Say }) {
  const [newTask, setNewTask] = useState('');
  const nodeLinks = workspaceLinks.links.filter((l) => l.nodeId === node.id);
  const linkedKeys = new Set(nodeLinks.map((l) => `${l.targetKind}:${l.targetId}`));
  const candidates = [
    ...workspaceLinks.notes
      .filter((n) => !linkedKeys.has(`thought:${n.id}`))
      .map((n) => ({ value: `thought:${n.id}`, label: `${say('linkedNote')}: ${n.title}` })),
    ...workspaceLinks.todos
      .filter((t) => !linkedKeys.has(`todo:${t.id}`))
      .map((t) => ({ value: `todo:${t.id}`, label: `${say('linkedTask')}: ${t.title}` })),
  ];
  const titleFor = (l: WorkspaceLinksApi['links'][number]) =>
    l.targetKind === 'todo'
      ? (workspaceLinks.todos.find((t) => t.id === l.targetId)?.title ?? say('linkedTask'))
      : (workspaceLinks.notes.find((n) => n.id === l.targetId)?.title ?? say('linkedNote'));

  return (
    <Section title={say('linkedItems')}>
      {nodeLinks.length > 0 && (
        <div style={{ display: 'grid', gap: 4, marginBottom: 6 }}>
          {nodeLinks.map((l) => (
            <div key={l.connectionId} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                style={{ flex: 1, justifyContent: 'flex-start', gap: 5, overflow: 'hidden' }}
                title={say('openLinked')}
                onClick={() => workspaceLinks.onOpenTarget(l.targetKind, l.targetId)}
              >
                {l.targetKind === 'todo' ? <CheckSquare size={12} /> : <FileText size={12} />}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleFor(l)}</span>
                <ExternalLink size={11} style={{ marginLeft: 'auto', flexShrink: 0 }} />
              </button>
              <button
                type="button"
                className="de-icon-btn"
                title={say('unlinkItem')}
                aria-label={say('unlinkItem')}
                onClick={() => workspaceLinks.onUnlink(l.connectionId)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {candidates.length > 0 && (
        <SelectField
          label={say('linkExisting')}
          value="-"
          options={[{ value: '-', label: say('linkExisting') }, ...candidates]}
          onChange={(val) => {
            if (val === '-') return;
            const sep = val.indexOf(':');
            const kind = val.slice(0, sep) as 'thought' | 'todo';
            const targetId = val.slice(sep + 1);
            workspaceLinks.onLink(node.id, node.name, kind, targetId);
          }}
        />
      )}
      <form
        style={{ display: 'flex', gap: 4, marginTop: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!newTask.trim()) return;
          workspaceLinks.onCreateTodoAndLink(node.id, node.name, newTask);
          setNewTask('');
        }}
      >
        <input
          type="text"
          className="de-hex"
          style={{ flex: 1, textAlign: 'left', padding: '4px 6px' }}
          placeholder={say('addLinkedTask')}
          aria-label={say('addLinkedTask')}
          value={newTask}
          onChange={(e) => setNewTask(e.target.value)}
        />
        <button type="submit" className="btn btn--secondary btn--sm" aria-label={say('addLinkedTask')} disabled={!newTask.trim()}>
          <Plus size={12} aria-hidden="true" />
        </button>
      </form>
    </Section>
  );
}

/** A picture that was put on the page, not a shape or frame that happens to have one. */
const isPhoto = (n: DesignNode): boolean => n.type === 'rectangle' && !!imageOf(n);
const nodeKind = (n: DesignNode): StringKey =>
  (n.variantSet ? 'variantSet' : n.component ? 'component' : n.instanceOf ? 'instance' : n.slot && n.type === 'frame' ? 'slot' : n.type === 'polygon' && (n.starRatio ?? 1) < 1 ? 'star' : isPhoto(n) ? 'image' : n.type === 'line' && (n.arrowEnd || n.arrowStart) ? 'arrow' : n.type);

function ComponentRow({ actions, say }: { actions: Actions; say: Say }) {
  const { main, changed, instances, isMain, canCombine, canMake } = actions.components;
  if (!main && !changed && !instances && !isMain && !canCombine && !canMake) return null;
  return (
    <div className="de-component-row">
      {isMain && <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.addVariant(say('variant'))}>{say('addVariant')}</button>}
      {canMake && !canCombine && <button type="button" className="btn btn--secondary btn--sm" title="Ctrl+Alt+K" onClick={actions.makeComponents}>{say('makeComponent')}</button>}
      {canCombine && <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.combineVariants(say('variant'))}>{say('combineVariants')}</button>}
      {main && <button type="button" className="btn btn--secondary btn--sm" onClick={actions.goToMain}>{say('goToMain')}</button>}
      {changed && <button type="button" className="btn btn--secondary btn--sm" onClick={actions.resetChanges}>{say('resetChanges')}</button>}
      {instances && <button type="button" className="btn btn--secondary btn--sm" onClick={actions.detachInstances}>{say('detach')}</button>}
    </div>
  );
}

function BooleanSettings({ actions, nodes, say }: Part) {
  if (nodes.length !== 1) return null;
  const [n] = nodes;
  if (n.type !== 'group' || !n.booleanOp) return null;
  return (
    <Section title={say('combine')}>
      <div className="de-with-button">
        <SelectField<BooleanOp>
          label={say('combine')}
          value={n.booleanOp}
          options={[
            { value: 'union', label: say('union') },
            { value: 'subtract', label: say('subtract') },
            { value: 'intersect', label: say('intersect') },
            { value: 'exclude', label: say('exclude') },
          ]}
          onChange={(op) => actions.editor.edit((e) => setBooleanOp(e, n.id, op))}
        />
        <button type="button" className="btn btn--secondary btn--sm" onClick={actions.flatten}>
          {say('flatten')}
        </button>
      </div>
      <p className="de-hint">{say('booleanLiveHint')}</p>
    </Section>
  );
}

function VectorPathSettings({ actions, nodes, say, onNotice }: Part & { onNotice: (message: string) => void }) {
  const editingVector = useStore(actions.editor.store, (s) => s.editingVector);
  const selPoint = useStore(actions.editor.store, (s) => s.selectedVectorPoint);
  const points = useStore(actions.editor.store, (s) => s.vectorPoints);
  const tool = useStore(actions.editor.store, (s) => s.tool);
  if (nodes.length !== 1) return null;
  const [n] = nodes;
  const isEditing = editingVector === n.id;
  const basic = ['rectangle', 'ellipse', 'polygon'].includes(n.type);
  if (n.type !== 'vector' && !basic || !withPoints(actions.editor.state.doc, n.id) || (basic && isPhoto(n) && !isEditing)) return null;
  const pathCount = n.vector?.paths.length ?? 0;
  const hasOpen = Boolean(n.vector?.paths.some((p) => !p.closed));
  const own = [...new Set(ownFills(n).flatMap((p) => (p.type === 'solid' ? [p.color] : [])))];
  return (
    <Section
      title={say('pathEditing')}
      action={(
        <button type="button" className="btn btn--secondary btn--sm" title={basic && !isEditing ? say('editPointsHint') : undefined} onClick={actions.toggleEditVector}>
          {isEditing ? say('done') : say('editPoints')}
        </button>
      )}
    >
      {(!basic || isEditing) && <div className="de-scale-bar">
        <button type="button" className="btn btn--secondary btn--sm" onClick={actions.addVectorPoint}>{say('addPoint')}</button>
        <button type="button" className="btn btn--secondary btn--sm" disabled={!selPoint && !isEditing} onClick={actions.deleteVectorPoint}>{say('deletePoint')}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.setVectorPointMode('corner')}>{say('pointCorner')}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.setVectorPointMode('smooth')}>{say('pointSmooth')}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => onNotice(say(({ split: 'splitDone', 'pick-point': 'splitPick', 'end-point': 'splitEnd' } as const)[actions.splitVectorPath()]))}>{say('splitPath')}</button>
        <button type="button" className="btn btn--secondary btn--sm" disabled={!hasOpen && pathCount < 2 && points.length !== 2} onClick={() => onNotice(say(actions.joinVectorPaths() === 'joined' ? 'joinDone' : 'joinNothing'))}>{say('joinPath')}</button>
        {isEditing && points.length === 2 && <button type="button" className="btn btn--secondary btn--sm" disabled={actions.pickedLine === null} onClick={actions.deleteLine}>{say('deleteLine')}</button>}
      </div>}
      {isEditing && tool !== 'width-tool' && <p className="de-hint">{say('networkHint')}</p>}
      {own.length > 0 && (
        <div role="group" aria-label={say('areaColors')} style={{ display: 'grid', gap: 6 }}>
          {own.map((c, i) => <ColorRow key={i} editor={actions.editor} label={say('areaColor', { n: i + 1 })} color={c} onChange={(to) => actions.setAreaColor(c, to)} />)}
          <button type="button" className="btn btn--secondary btn--sm" onClick={actions.clearAreaColors}>{say('areaClear')}</button>
        </div>
      )}
      {tool === 'width-tool' && <p className="de-hint">{say('widthHint')}</p>}
      {isEditing && points.length > 1 && <p className="de-hint" role="status">{say('pointsPicked', { count: points.length })}</p>}
      {isEditing && points.length > 0 && n.strokeWidth > 0 && n.strokes.length > 0 && (
        <div className="de-grid">
          <NumberField
            label={say('pointWidth')} icon={<Spline size={13} />} min={0} mixedLabel={say('mixed')}
            value={shared(points, (p) => Math.round((n.vector?.paths[p.path]?.points[p.index]?.w ?? 1) * n.strokeWidth * 10) / 10)}
            onChange={(v) => actions.setPointWidth(Math.round((v / n.strokeWidth) * 100) / 100)}
          />
        </div>
      )}
    </Section>
  );
}

/** An icon as one thing: another drawing, its color and its line. */
function IconSettings({ actions, nodes, say, onSwap }: Part & { onSwap?: () => void }) {
  const { editor } = actions;
  const paint = iconPaint(editor.state.doc, nodes[0].id);
  const lined = nodes.every((n) => ICON_SETS[n.icon!.set as IconSet]?.line);
  const each = (change: Parameters<typeof dressIcon>[2], key: string) => editor.edit((e) => nodes.forEach((n) => dressIcon(e, n.id, change)), `icon-${key}`);
  return (
    <Section title={say('icon')}>
      {paint?.type === 'solid' && <ColorRow editor={editor} label={say('color')} color={paint.color} onChange={(color) => each({ paint: { ...paint, color, style: undefined } }, 'color')} />}
      {lined && <NumberField label={say('strokeWidth')} icon={<Minus size={13} />} min={0.5} max={6} step={0.25} value={shared(nodes, (n) => n.icon!.weight)} mixedLabel={say('mixed')} onChange={(weight) => each({ weight }, 'weight')} />}
      {lined && <p className="de-hint">{say('iconLineHint')}</p>}
      {onSwap && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={onSwap}>{say('swapIcon')}</button>}
    </Section>
  );
}

function SlotSettings({ actions, nodes, say }: Part) {
  const allNodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  if (nodes.length !== 1) return null;
  const [n] = nodes;

  if (canMarkSlot(allNodes, n.id)) {
    return (
      <Section title={say('slot')}>
        <div className="de-slot-box">
          <p className="de-hint">{say('slotMainHint')}</p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.toggleSlot(n.id)}>
            <SquareDashed size={13} />
            <span>{say(n.slot ? 'unmarkSlot' : 'markAsSlot')}</span>
          </button>
        </div>
      </Section>
    );
  }

  if (isInstanceSlot(allNodes, n.id)) {
    return (
      <Section title={say('slot')}>
        <div className="de-slot-box">
          <div className="de-slot-row">
            <span className={`de-slot-pill${n.slotOverridden ? ' is-custom' : ''}`}>
              <SquareDashed size={11} aria-hidden="true" />
              <span>{say(n.slotOverridden ? 'slotCustomized' : 'slotDefault')}</span>
            </span>
            {n.slotOverridden && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.resetSlot(n.id)}>
                <RotateCw size={12} />
                <span>{say('resetSlot')}</span>
              </button>
            )}
          </div>
          <p className="de-hint">{say('slotHint')}</p>
        </div>
      </Section>
    );
  }

  if (n.instanceOf) {
    const slots = slotsInInstance(allNodes, n.id);
    if (!slots.length) return null;
    return (
      <Section title={say('slots')}>
        <div className="de-slot-box">
          {slots.map((s) => (
            <div key={s.id} className="de-slot-row">
              <button type="button" className="de-slot-link" onClick={() => actions.editor.select([s.id])}>
                <SquareDashed size={12} aria-hidden="true" />
                <span>{s.name}</span>
                <small>{say(s.slotOverridden ? 'slotCustomized' : 'slotDefault')}</small>
              </button>
              {s.slotOverridden && (
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.resetSlot(s.id)}>
                  <RotateCw size={11} />
                  <span>{say('resetSlot')}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      </Section>
    );
  }

  return null;
}

/** Shows per-property override badges on a selected instance layer, each resettable in 1 click. */
function OverrideChips({ actions, nodes, say }: Part) {
  if (nodes.length !== 1) return null;
  const [n] = nodes;
  const overrides = n.overrides;
  if (!overrides?.length) return null;
  return (
    <div className="de-overrides" aria-label={say('inspectOverrides')}>
      {overrides.map((prop) => (
        <button
          key={prop}
          type="button"
          className="de-override-chip"
          title={say('resetProperty', { name: prop })}
          onClick={() => actions.resetProperty([prop])}
        >
          <span className="de-override-dot" aria-hidden="true" />
          <span>{prop}</span>
          <RotateCw size={10} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export interface Part { actions: Actions; nodes: DesignNode[]; say: Say }

function PageSettings({ actions }: { actions: Actions }) {
  const say = useSay();
  const { editor } = actions;
  const page = useStore(editor.store, (s) => s.doc.pages[s.pageId]);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const used = useUsedColors(editor);
  const set = (background: string) => editor.edit((e) => e.patchPage(page.id, { background }), `page:${page.id}`);
  return (
    <Section title={say('pageBackground')}>
      <div className="de-paint-row">
        <button type="button" className="de-chip" aria-label={say('editColor', { name: say('pageBackground') })} aria-expanded={!!anchor}
          style={{ background: page.background }} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} />
        <HexField value={page.background} label={say('hex')} onChange={set} />
      </div>
      {anchor && (
        <Popover anchor={anchor} label={say('pageBackground')} onClose={() => setAnchor(null)}>
          <ColorArea color={page.background} opacity={1} used={used} onChange={(c) => set(c)} />
        </Popover>
      )}
    </Section>
  );
}

function AlignRow({ actions, count, inFrame, say }: { actions: Actions; count: number; inFrame: boolean; say: Say }) {
  const points = useStore(actions.editor.store, (s) => (s.editingVector ? s.vectorPoints.length : 0));
  const off = count < 2 && !inFrame && points < 2;
  return (
    <div className="de-align" role="group" aria-label={say('position')}>
      <IconButton label={say('alignLeft')} hint="Alt+A" disabled={off} onClick={() => actions.align('left')}><AlignStartVertical size={16} /></IconButton>
      <IconButton label={say('alignCenter')} hint="Alt+H" disabled={off} onClick={() => actions.align('center')}><AlignCenterVertical size={16} /></IconButton>
      <IconButton label={say('alignRight')} hint="Alt+D" disabled={off} onClick={() => actions.align('right')}><AlignEndVertical size={16} /></IconButton>
      <IconButton label={say('alignTop')} hint="Alt+W" disabled={off} onClick={() => actions.align('top')}><AlignStartHorizontal size={16} /></IconButton>
      <IconButton label={say('alignMiddle')} hint="Alt+V" disabled={off} onClick={() => actions.align('middle')}><AlignCenterHorizontal size={16} /></IconButton>
      <IconButton label={say('alignBottom')} hint="Alt+S" disabled={off} onClick={() => actions.align('bottom')}><AlignEndHorizontal size={16} /></IconButton>
      {count > 2 && (
        <>
          <IconButton label={say('distributeX')} onClick={() => actions.distribute('x')}><AlignHorizontalSpaceAround size={16} /></IconButton>
          <IconButton label={say('distributeY')} onClick={() => actions.distribute('y')}><AlignVerticalSpaceAround size={16} /></IconButton>
        </>
      )}
    </div>
  );
}

function Layout({ actions, nodes, say, inFrame, flows, inLayout }: Part & { inFrame: boolean; flows: boolean; inLayout: boolean }) {
  const { editor } = actions;
  const mixed = say('mixed');
  const ids = nodes.map((n) => n.id);
  const h = [['left', 'cLeft'], ['right', 'cRight'], ['left-right', 'cLeftRight'], ['center', 'cCenter'], ['scale', 'cScale']] as const;
  const v = [['top', 'cTop'], ['bottom', 'cBottom'], ['top-bottom', 'cTopBottom'], ['center', 'cCenter'], ['scale', 'cScale']] as const;
  const resize = (size: { width?: number; height?: number }) =>
    editor.edit((e) => ids.forEach((id) => setSize(e, id, size)), `size:${Object.keys(size)}:${ids}`);
  const text = nodes.every((n) => n.type === 'text');
  const line = nodes.some((n) => n.type === 'line');
  const scaling = useStore(editor.store, (s) => s.tool === 'scale');
  // A turned layer is where people see it: at the box around it, not at the one it had before it was turned.
  const box = (n: DesignNode) => transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height });
  const moveTo = (axis: 'x' | 'y', to: (now: number) => number) => {
    actions.patch((n) => { const now = box(n)[axis]; return { [axis]: round(n[axis] + to(now) - now, 4) }; }, axis);
    actions.follow();
  };
  const sizeEach = (key: 'width' | 'height', step: (v: number) => number) => (scaling
    ? actions.scaleBy(step(nodes[0][key]) / nodes[0][key])
    : editor.edit((e) => ids.forEach((id) => setSize(e, id, { [key]: step(e.nodes[id][key]) })), `each:${key}:${ids}`));
  const setTo = (key: 'width' | 'height', value: number) => (scaling && nodes[0][key] ? actions.scaleBy(value / nodes[0][key]) : resize({ [key]: value }));
  const turned = nodes.length === 1 && nodes[0].rotation && !line ? box(nodes[0]) : null;
  const resting = nodes.length === 1 && !nodes[0].rotation ? actions.resting.length : 0;
  const frames = nodes.every((n) => n.type === 'frame');
  return (
    <Section title={say('position')}>
      <div className="de-grid">
        <NumberField label="X" icon="X" value={shared(nodes, (n) => round(box(n).x))} disabled={flows} mixedLabel={mixed} onChange={(x) => moveTo('x', () => x)} onEach={(step) => moveTo('x', step)} />
        <NumberField label="Y" icon="Y" value={shared(nodes, (n) => round(box(n).y))} disabled={flows} mixedLabel={mixed} onChange={(y) => moveTo('y', () => y)} onEach={(step) => moveTo('y', step)} />
        <NumberField label={say('width')} icon={<MoveHorizontal size={13} />} min={1} value={shared(nodes, (n) => n.width)} mixedLabel={mixed} onChange={(width) => setTo('width', width)} onEach={(step) => sizeEach('width', step)} />
        <NumberField label={say('height')} icon={<MoveVertical size={13} />} min={1} disabled={line} value={shared(nodes, (n) => n.height)} mixedLabel={mixed} onChange={(height) => setTo('height', height)} onEach={(step) => sizeEach('height', step)} />
        {turned && <p className="de-hint de-grid__wide">{say('turnedBox', { width: round(turned.width, 1), height: round(turned.height, 1) })}</p>}
        {(flows || frames) && (['sizeX', 'sizeY'] as const).map((key) => (
          <SelectField<Sizing> key={key} label={say(key === 'sizeX' ? 'sizingX' : 'sizingY')} value={shared(nodes, (n) => n[key] ?? 'fixed')} mixedLabel={mixed}
            options={[
              { value: 'fixed', label: say(nodes.every((n) => n.type === 'text') ? 'sOwn' : 'sFixed') },
              ...(frames ? [{ value: 'hug' as const, label: say('sHug') }] : []),
              ...(flows && !line ? [{ value: 'fill' as const, label: say('sFill') }] : []),
            ]}
            onChange={(next) => actions.patch({ [key]: next === 'fixed' ? undefined : next })} />
        ))}
        <NumberField label={say('rotation')} icon={<RotateCw size={12} />} unit="°" value={shared(nodes, (n) => n.rotation)} mixedLabel={mixed}
          onChange={actions.turnTo} onEach={(step) => actions.turnTo(step(0))} />
        <div className="de-buttons">
          <div role="group" aria-label={say('turnAndFlip')}>
            <IconButton label={say('quarterTurn')} onClick={actions.quarterTurn}><RotateCwSquare size={15} /></IconButton>
            <IconButton label={say('flipX')} hint="Shift+H" onClick={() => actions.flip('x')}><FlipHorizontal2 size={15} /></IconButton>
            <IconButton label={say('flipY')} hint="Shift+V" onClick={() => actions.flip('y')}><FlipVertical2 size={15} /></IconButton>
            {!line && <IconButton label={say('lockRatio')} on={nodes.every((n) => n.lockRatio)} onClick={() => { const on = !nodes.every((n) => n.lockRatio); actions.patch({ lockRatio: on || undefined }); }}><Proportions size={15} /></IconButton>}
          </div>
        </div>
        {text && (
          <SelectField label={say('size')} value={shared(nodes, (n) => n.textResize!)} mixedLabel={mixed}
            options={[{ value: 'auto-width', label: say('autoWidth') }, { value: 'auto-height', label: say(nodes.some((n) => n.textStyle?.vertical) ? 'autoColumns' : 'autoHeight') }, { value: 'fixed', label: say('fixedSize') }]}
            onChange={(textResize) => actions.patch({ textResize })} />
        )}
      </div>
      {nodes.length > 1 && nodes.every((n) => n.type !== 'frame') && <button type="button" className="de-link" title="Ctrl+G" onClick={actions.group}>{say('groupToTurn')}</button>}
      {resting > 0 && <button type="button" className="de-link" onClick={actions.groupWithResting}>{say('groupResting', { count: resting })}</button>}
      {(flows || nodes.every((n) => n.layout)) && <Limits actions={actions} nodes={nodes} say={say} />}
      {inLayout && (
        <label className="de-check">
          <input type="checkbox" checked={shared(nodes, (n) => !!n.absolute) === true} onChange={(e) => actions.patch({ absolute: e.target.checked || undefined })} />
          {say('absolute')}
        </label>
      )}
      {inFrame && (
        <fieldset className="de-constraints">
          <legend>{say('constraints')}</legend>
          <SelectField<HConstraint> label={say('width')} value={shared(nodes, (n) => n.constraints.h)} mixedLabel={mixed}
            options={h.map(([value, key]) => ({ value, label: say(key) }))}
            onChange={(next) => actions.patch((n) => ({ constraints: { ...n.constraints, h: next } }))} />
          <SelectField<VConstraint> label={say('height')} value={shared(nodes, (n) => n.constraints.v)} mixedLabel={mixed}
            options={v.map(([value, key]) => ({ value, label: say(key) }))}
            onChange={(next) => actions.patch((n) => ({ constraints: { ...n.constraints, v: next } }))} />
        </fieldset>
      )}
    </Section>
  );
}

/** Tools that need a word of explanation instead of settings. */
const TOOL_HINTS: Partial<Record<Tool, StringKey>> = { lasso: 'lassoHint', 'width-tool': 'widthHint', knife: 'knifeHint', scissors: 'scissorsHint' };

/** Smallest and largest size inside auto layout. An empty field means no limit. */
function Limits({ actions, nodes, say }: Part) {
  const keys = ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const;
  const [open, setOpen] = useState(false);
  const any = nodes.some((n) => keys.some((k) => n[k] !== undefined));
  if (!open && !any) return <button type="button" className="de-link" onClick={() => setOpen(true)}>{say('addLimits')}</button>;
  return (
    <div className="de-grid">
      {keys.map((key) => {
        const value = shared(nodes, (n) => n[key]);
        return (
          <label key={key} className="de-field" title={say(key)}>
            <span className="de-field__icon">{key.endsWith('Width') ? <MoveHorizontal size={13} /> : <MoveVertical size={13} />}</span>
            <input key={String(value)} type="text" inputMode="decimal" aria-label={say(key)} placeholder={value === MIXED ? say('mixed') : say(key)} defaultValue={value === MIXED ? '' : value ?? ''}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              onBlur={(e) => {
                const text = e.currentTarget.value.trim();
                const next = text ? readNumber(text, null) : null;
                if (text && next === null) { e.currentTarget.value = value === MIXED ? '' : String(value ?? ''); return; }
                if (!text && value === MIXED) return;
                const size = next === null ? undefined : Math.max(1, next);
                if (size !== value) actions.patch({ [key]: size });
              }} />
          </label>
        );
      })}
    </div>
  );
}

/** Mode and column grid of a frame. */
function FrameExtras({ actions, nodes, say }: Part) {
  const modes = sorted(useStore(actions.editor.store, (s) => s.doc.styles.modes));
  const mixed = say('mixed');
  const grids = nodes.filter((n) => n.grid);
  const setGrid = (change: Partial<ColumnGrid>, key: string) => actions.patch((n) => (n.grid ? { grid: { ...n.grid, ...change } } : {}), key);
  return (
    <>
      {modes.length > 1 && (
        <Section title={say('mode')}>
          <SelectField label={say('mode')} value={shared(nodes, (n) => n.mode ?? '-')} mixedLabel={mixed}
            options={[{ value: '-', label: say('modeAuto') }, ...modes.map((m) => ({ value: m.id, label: shownName(m.name) }))]}
            onChange={(mode) => actions.patch({ mode: mode === '-' ? undefined : mode })} />
        </Section>
      )}
      <Section title={say('grid')} action={grids.length
        ? <IconButton label={say('removeGrid')} onClick={() => actions.patch({ grid: undefined })}><Minus size={15} /></IconButton>
        : <IconButton label={say('addGrid')} onClick={() => actions.patch((n) => ({ grid: n.width < 700 ? { columns: 4, gutter: 16, margin: 16 } : { columns: 12, gutter: 24, margin: 80 } }))}><Plus size={15} /></IconButton>}>
        {grids.length > 0 && (
          <div className="de-grid de-grid--three">
            <NumberField label={say('columns')} icon={<Columns3 size={13} />} min={1} max={48} places={0} value={shared(grids, (n) => n.grid!.columns)} mixedLabel={mixed} onChange={(columns) => setGrid({ columns }, 'columns')} />
            <NumberField label={say('gutter')} icon={<AlignHorizontalSpaceAround size={13} />} min={0} max={500} value={shared(grids, (n) => n.grid!.gutter)} mixedLabel={mixed} onChange={(gutter) => setGrid({ gutter }, 'gutter')} />
            <NumberField label={say('margin')} icon={<MoveHorizontal size={13} />} min={0} max={2000} value={shared(grids, (n) => n.grid!.margin)} mixedLabel={mixed} onChange={(margin) => setGrid({ margin }, 'margin')} />
          </div>
        )}
      </Section>
      <PrintSettings actions={actions} nodes={nodes} say={say} />
    </>
  );
}

function AutoLayoutSettings({ actions, nodes, say }: Part) {
  const mixed = say('mixed');
  const [each, setEach] = useState(false);
  const styles = useStore(actions.editor.store, (s) => s.doc.styles);
  const spacings = numberTokens(styles, 'spacing');
  const on = nodes.filter((n) => n.layout);
  if (!on.length) {
    return (
      <Section title={say('autoLayout')} action={<IconButton label={say('addLayout')} hint="Shift+A" onClick={actions.autoLayout}><Plus size={15} /></IconButton>}>
        <p className="de-hint">{say('layoutHint')}</p>
      </Section>
    );
  }
  const set = (change: Partial<AutoLayout>, key?: string) => actions.patch((n) => (n.layout ? {
    layout: { ...n.layout, ...change },
    ...(change.gap !== undefined && n.tokenRefs?.gap ? { tokenRefs: { ...n.tokenRefs, gap: undefined } } : {}),
  } : {}), key);
  const pad = (sides: number[], value: number) => actions.patch((n) => {
    if (!n.layout) return {};
    const padding = [...n.layout.padding] as AutoLayout['padding'];
    sides.forEach((i) => { padding[i] = value; });
    let tokenRefs = n.tokenRefs;
    if (tokenRefs?.padding) {
      const nextPad: [string?, string?, string?, string?] = [...tokenRefs.padding];
      sides.forEach((i) => { nextPad[i] = undefined; });
      tokenRefs = { ...tokenRefs, padding: nextPad.some(Boolean) ? nextPad : undefined };
    }
    return { layout: { ...n.layout, padding }, tokenRefs };
  }, `pad${sides}`);
  const bindGapToken = (tokenId: string) => actions.patch((n) => {
    if (!n.layout) return {};
    const nextRefs = { ...(n.tokenRefs ?? {}), gap: tokenId === '-' ? undefined : tokenId };
    return { tokenRefs: nextRefs };
  });
  const bindPadToken = (tokenId: string) => actions.patch((n) => {
    if (!n.layout) return {};
    const tid = tokenId === '-' ? undefined : tokenId;
    const nextRefs = { ...(n.tokenRefs ?? {}), padding: tid ? [tid, tid, tid, tid] as [string, string, string, string] : undefined };
    return { tokenRefs: nextRefs };
  });
  const read = <T,>(get: (l: AutoLayout) => T) => shared(on, (n) => get(n.layout!));
  const layoutMode = read((l) => l.mode ?? 'flex');
  const isGridMode = layoutMode === 'grid';
  const direction = read((l) => l.direction);
  const justify = read((l) => l.justify);
  const align = read((l) => l.align);
  const gapTok = shared(on, (n) => n.tokenRefs?.gap ?? '-');
  const padTok = shared(on, (n) => {
    const p = n.tokenRefs?.padding;
    if (!p?.[0]) return '-';
    return p.every((x) => x === p[0]) ? p[0] : '-';
  });
  const spots = ['start', 'center', 'end'] as const;
  const padField = (key: StringKey, sides: number[], icon: React.ReactNode) => (
    <NumberField key={key} label={say(key)} icon={icon} min={0} max={2000} mixedLabel={mixed} value={shared(on.flatMap((n) => sides.map((i) => n.layout!.padding[i])), (v) => v)} onChange={(v) => pad(sides, v)}
      onEach={(step) => actions.patch((n) => (n.layout ? { layout: { ...n.layout, padding: n.layout.padding.map((v, i) => (sides.includes(i) ? step(v) : v)) as AutoLayout['padding'] } } : {}))} />
  );
  return (
    <Section title={say('autoLayout')} action={<IconButton label={say('removeLayout')} onClick={actions.dropLayout}><Minus size={15} /></IconButton>}>
      <div className="de-auto">
        <div className="de-spots" role="group" aria-label={say('place')}>
          {spots.flatMap((y) => spots.map((x) => {
            const [j, a] = !isGridMode && direction === 'column' ? [y, x] : [x, y];
            const picked = align === a && (justify === j || (!isGridMode && justify === 'between'));
            const name = `${say(({ start: 'alignLeft', center: 'alignCenter', end: 'alignRight' } as const)[x])}, ${say(({ start: 'alignTop', center: 'alignMiddle', end: 'alignBottom' } as const)[y])}`;
            return <button key={`${x}${y}`} type="button" aria-label={name} title={name} aria-pressed={picked} onClick={() => set({ justify: !isGridMode && justify === 'between' ? 'between' : j, align: a })}><i /></button>;
          }))}
        </div>
        <div className="de-auto__side">
          <div className="de-buttons">
            <div role="group" aria-label={say('autoLayout')}>
              <IconButton label={say('row')} on={!isGridMode && direction === 'row'} onClick={() => set({ mode: 'flex', direction: 'row' })}><ArrowRight size={15} /></IconButton>
              <IconButton label={say('column')} on={!isGridMode && direction === 'column'} onClick={() => set({ mode: 'flex', direction: 'column', wrap: false })}><ArrowDown size={15} /></IconButton>
              <IconButton label={say('gridLayout')} on={isGridMode} onClick={() => set({ mode: 'grid', columns: 2, wrap: false })}><LayoutGrid size={15} /></IconButton>
              {!isGridMode && (
                <>
                  <IconButton label={say('wrap')} on={read((l) => l.wrap) === true} disabled={direction !== 'row'} onClick={() => set({ wrap: read((l) => l.wrap) !== true })}><WrapText size={15} /></IconButton>
                  <IconButton label={say('spread')} on={justify === 'between'} onClick={() => set({ justify: justify === 'between' ? 'start' : 'between' })}><AlignHorizontalSpaceBetween size={15} /></IconButton>
                </>
              )}
            </div>
          </div>
          <NumberField label={say('gap')} icon={<AlignHorizontalSpaceAround size={13} />} min={0} max={2000} value={read((l) => l.gap)} mixedLabel={mixed} onChange={(gap) => set({ gap }, 'gap')} onEach={(step) => actions.patch((n) => (n.layout ? { layout: { ...n.layout, gap: step(n.layout.gap) } } : {}))} />
        </div>
      </div>
      {isGridMode && (
        <div className="de-grid">
          <NumberField label={say('gridCols')} icon={<Columns3 size={13} />} min={1} max={24} places={0} value={read((l) => l.columns ?? 2)} mixedLabel={mixed} onChange={(columns) => set({ columns }, 'gridCols')} />
          <NumberField label={say('rowGap')} icon={<AlignVerticalSpaceAround size={13} />} min={0} max={2000} value={read((l) => l.rowGap ?? l.gap)} mixedLabel={mixed} onChange={(rowGap) => set({ rowGap }, 'rowGap')} />
        </div>
      )}
      <div className="de-with-button">
        {padField('padX', [1, 3], <MoveHorizontal size={13} />)}
        {padField('padY', [0, 2], <MoveVertical size={13} />)}
        <IconButton label={say('padEach')} on={each} onClick={() => setEach(!each)}><Scan size={14} /></IconButton>
      </div>
      {each && (
        <div className="de-grid">
          {padField('padT', [0], <ArrowUpToLine size={13} />)}{padField('padR', [1], <ArrowRightToLine size={13} />)}
          {padField('padB', [2], <ArrowDownToLine size={13} />)}{padField('padL', [3], <ArrowLeftToLine size={13} />)}
        </div>
      )}
      {spacings.length > 0 && (
        <div className="de-grid">
          <SelectField
            label={`${say('gap')} ${say('bindToken')}`}
            value={gapTok}
            mixedLabel={mixed}
            options={[{ value: '-', label: `${say('gap')}: ${say('tokenNone')}` }, ...spacings.map((t) => ({ value: t.id, label: `${t.name} (${resolveNumberToken(styles, t).value}px)` }))]}
            onChange={bindGapToken}
          />
          <SelectField
            label={`${say('padX')} ${say('bindToken')}`}
            value={padTok}
            mixedLabel={mixed}
            options={[{ value: '-', label: `${say('boxPadding')}: ${say('tokenNone')}` }, ...spacings.map((t) => ({ value: t.id, label: `${t.name} (${resolveNumberToken(styles, t).value}px)` }))]}
            onChange={bindPadToken}
          />
        </div>
      )}
    </Section>
  );
}

export const BLENDS: [BlendMode, StringKey][] = [
  ['normal', 'bNormal'], ['darken', 'bDarken'], ['multiply', 'bMultiply'], ['color-burn', 'bColorBurn'], ['lighten', 'bLighten'], ['screen', 'bScreen'],
  ['color-dodge', 'bColorDodge'], ['overlay', 'bOverlay'], ['soft-light', 'bSoftLight'], ['hard-light', 'bHardLight'], ['difference', 'bDifference'], ['exclusion', 'bExclusion'],
  ['hue', 'bHue'], ['saturation', 'bSaturation'], ['color', 'bColor'], ['luminosity', 'bLuminosity'], ['plus-lighter', 'bPlusLighter'],
];

function Appearance({ actions, nodes, say }: Part) {
  const mixed = say('mixed');
  const [each, setEach] = useState(false);
  const styles = useStore(actions.editor.store, (s) => s.doc.styles);
  const radii = numberTokens(styles, 'radius');
  const booleans = booleanTokens(styles);
  const baseMode = firstMode(styles);
  const cornered = nodes.every((n) => n.type === 'rectangle' || n.type === 'frame');
  const polygon = nodes.every((n) => n.type === 'polygon');
  const uniform = shared(nodes.flatMap((n) => n.radius), (r) => r);
  const radiusTok = shared(nodes, (n) => n.tokenRefs?.radius ?? '-');
  const visibleTok = shared(nodes, (n) => n.tokenRefs?.visible ?? '-');
  const most = Math.max(...nodes.map((n) => Math.min(n.width, n.height) / 2));
  const set = (i: number, value: number) => actions.patch((n) => {
    const radius = [...n.radius] as DesignNode['radius'];
    radius[i] = value;
    const tokenRefs = n.tokenRefs?.radius ? { ...n.tokenRefs, radius: undefined } : n.tokenRefs;
    return { radius, tokenRefs };
  }, `radius${i}`);
  return (
    <Section title={say('layer')}>
      <div className="de-grid">
        <NumberField label={say('layerOpacity')} icon={say('layerShort')} unit="%" min={0} max={100} places={0} mixedLabel={mixed}
          value={percent(shared(nodes, (n) => n.opacity))} onChange={(v) => actions.patch({ opacity: v / 100 }, 'opacity')}
          onEach={(step) => actions.patch((n) => ({ opacity: step(n.opacity * 100) / 100 }))} />
        <SelectField<BlendMode> label={say('blend')} value={shared(nodes, (n) => n.blendMode)} mixedLabel={mixed}
          options={BLENDS.map(([value, key]) => ({ value, label: say(key) }))} onChange={(blendMode) => actions.patch({ blendMode })} />
        {cornered && (
          <div className="de-with-button">
            <NumberField label={say('radius')} icon={<Spline size={13} />} min={0} max={Math.max(most, 1)} value={uniform} mixedLabel={mixed}
              onChange={(r) => actions.patch((n) => ({
                radius: [r, r, r, r],
                ...(n.tokenRefs?.radius ? { tokenRefs: { ...n.tokenRefs, radius: undefined } } : {}),
              }), 'radius')}
              onEach={(step) => actions.patch((n) => ({ radius: n.radius.map(step) as DesignNode['radius'], ...(n.tokenRefs?.radius ? { tokenRefs: { ...n.tokenRefs, radius: undefined } } : {}) }))} />
            <IconButton label={say('radiusEach')} on={each} onClick={() => setEach(!each)}><Scan size={14} /></IconButton>
          </div>
        )}
        {cornered && radii.length > 0 && (
          <div className="de-with-button">
            <SelectField
              label={`${say('radius')} ${say('bindToken')}`}
              value={radiusTok}
              mixedLabel={mixed}
              options={[{ value: '-', label: `${say('radius')}: ${say('tokenNone')}` }, ...radii.map((t) => ({ value: t.id, label: `${t.name} (${resolveNumberToken(styles, t).value}px)` }))]}
              onChange={(id) => actions.patch((n) => ({ tokenRefs: { ...(n.tokenRefs ?? {}), radius: id === '-' ? undefined : id } }))}
            />
          </div>
        )}
        {booleans.length > 0 && (
          <div className="de-with-button">
            <SelectField
              label={say('visibilityToken')}
              value={visibleTok}
              mixedLabel={mixed}
              options={[
                { value: '-', label: `${say('visibilityToken')}: ${say('tokenNone')}` },
                ...booleans.map((b) => ({ value: b.id, label: `${b.name} (${booleanIn(styles, b, baseMode) ? say('boolOn') : say('boolOff')})` })),
              ]}
              onChange={(id) => actions.patch((n) => ({ tokenRefs: { ...(n.tokenRefs ?? {}), visible: id === '-' ? undefined : id } }))}
            />
          </div>
        )}
        {polygon && (
          <>
            <NumberField label={say('sides')} icon={<Triangle size={12} />} min={3} max={60} places={0} value={shared(nodes, (n) => n.sides!)} mixedLabel={mixed}
              onChange={(sides) => actions.patch({ sides }, 'sides')} />
            {nodes.every((n) => (n.starRatio ?? 1) < 1) && (
              <NumberField label={say('starRatio')} icon={<Minus size={12} />} unit="%" min={5} max={99} places={0} value={percent(shared(nodes, (n) => n.starRatio!))}
                mixedLabel={mixed} onChange={(v) => actions.patch({ starRatio: v / 100 }, 'star')} />
            )}
          </>
        )}
      </div>
      {nodes.every((n) => n.type === 'ellipse') && (
        <div className="de-grid de-grid--three">
          <NumberField
            label={say('arcStart')}
            icon="°"
            min={0}
            max={360}
            places={0}
            value={shared(nodes, (n) => n.arc?.start ?? 0)}
            mixedLabel={mixed}
            onChange={(start) => actions.patch((n) => {
              const cur = n.arc ?? { start: 0, sweep: 360, innerRatio: 0 };
              const next = { ...cur, start: ((start % 360) + 360) % 360 };
              return { arc: next.sweep >= 360 && next.innerRatio <= 0 ? undefined : next };
            }, 'arcStart')}
          />
          <NumberField
            label={say('arcSweep')}
            icon="◔"
            min={1}
            max={360}
            places={0}
            value={shared(nodes, (n) => n.arc?.sweep ?? 360)}
            mixedLabel={mixed}
            onChange={(sweep) => actions.patch((n) => {
              const cur = n.arc ?? { start: 0, sweep: 360, innerRatio: 0 };
              const next = { ...cur, sweep: Math.max(1, Math.min(360, sweep)) };
              return { arc: next.sweep >= 360 && next.innerRatio <= 0 ? undefined : next };
            }, 'arcSweep')}
          />
          <NumberField
            label={say('arcInner')}
            icon="◎"
            unit="%"
            min={0}
            max={99}
            places={0}
            value={percent(shared(nodes, (n) => n.arc?.innerRatio ?? 0))}
            mixedLabel={mixed}
            onChange={(v) => actions.patch((n) => {
              const cur = n.arc ?? { start: 0, sweep: 360, innerRatio: 0 };
              const next = { ...cur, innerRatio: Math.max(0, Math.min(0.99, v / 100)) };
              return { arc: next.sweep >= 360 && next.innerRatio <= 0 ? undefined : next };
            }, 'arcInner')}
          />
        </div>
      )}
      {cornered && each && (
        <div className="de-grid">
          {(['radiusTL', 'radiusTR', 'radiusBL', 'radiusBR'] as const).map((key) => {
            const i = { radiusTL: 0, radiusTR: 1, radiusBR: 2, radiusBL: 3 }[key];
            return (
              <NumberField key={key} label={say(key)} icon={<CornerIcon turn={i} />} min={0} max={Math.max(most, 1)} value={shared(nodes, (n) => n.radius[i])} mixedLabel={mixed}
                onChange={(r) => set(i, r)} onEach={(step) => actions.patch((n) => ({ radius: n.radius.map((v, k) => (k === i ? step(v) : v)) as DesignNode['radius'] }))} />
            );
          })}
        </div>
      )}
      {nodes.every((n) => n.type === 'frame') && (
        <label className="de-check">
          <input type="checkbox" checked={shared(nodes, (n) => !!n.clip) === true} onChange={(e) => actions.patch({ clip: e.target.checked })} />
          {say('clip')}
        </label>
      )}
    </Section>
  );
}

const CornerIcon = ({ turn }: { turn: number }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: `rotate(${turn * 90}deg)` }}>
    <path d="M2 11V7a5 5 0 0 1 5-5h4" />
  </svg>
);

const percent = (v: Maybe<number>): Maybe<number> => (v === MIXED ? MIXED : v * 100);

/** How readable the words are on what is behind them, or why that can't be told. */
export function ContrastPill({ contrast: c, say }: { contrast: TextContrast; say: Say }) {
  const unknown = c.doubt === 'picture' || c.doubt === 'blend';
  const grade = c.result.ratio >= (c.large ? 4.5 : 7) ? 'AAA' : c.ok ? 'AA' : say('contrastLow');
  const title = unknown ? say(c.doubt === 'picture' ? 'contrastPicture' : 'contrastBlend') : `${say('contrastLabel')}: ${c.result.ratio}:1 (${c.fg} / ${c.bg}). ${c.doubt ? `${say('contrastGradient')} ` : ''}${say(c.large ? 'contrastLarge' : 'contrastSmall')}`;
  return (
    <span className={`de-contrast-pill ${unknown ? 'is-unsure' : c.ok ? 'is-ok' : 'is-low'}`} title={title}>
      {unknown ? say('contrastUnsure') : `${c.doubt ? '≥ ' : ''}${c.result.ratio}:1 ${grade}`}
      <span className="sr-only">. {title}</span>
    </span>
  );
}

function TextSettings({
  actions, nodes, say, customFonts, onUploadFont, onDeleteFont,
}: Part & {
  customFonts?: CustomFontRecord[];
  onUploadFont?: (file: File) => Promise<string | null>;
  onDeleteFont?: (id: string) => Promise<void>;
}) {
  const mixed = say('mixed');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const used = useUsedColors(actions.editor);
  const { editor } = actions;
  // While some words are selected, everything that can differ between words applies to just them.
  const range = useStore(editor.store, (st) => st.textRange);
  const editing = useStore(editor.store, (st) => st.editingText);
  const picked = nodes.length === 1 && editing === nodes[0].id && range ? pickedRange(editor, nodes[0].id) : null;
  const looks = picked && looksIn(nodes[0], picked.start, picked.end);
  const fitWeight = (style: TextStyle) => {
    const f = findFont(style.fontFamily);
    if (!f) return style.fontWeight;
    if (f.weights?.length && !f.variable) {
      return f.weights.reduce((best, w) => (Math.abs(w - style.fontWeight) < Math.abs(best - style.fontWeight) ? w : best), f.weights[0]);
    }
    return Math.min(f.max, Math.max(f.min, style.fontWeight));
  };
  const set = (change: Partial<TextStyle>, key?: string) => {
    if (picked && Object.keys(change).every(isRunKey)) {
      const full = { ...styleWith(nodes[0].textStyle!, looks![0]), ...change };
      applyLook(editor, nodes[0].id, change.fontFamily ? { ...change, fontWeight: fitWeight(full) } : change, key);
      return;
    }
    actions.patch((n) => {
      const next = { ...n.textStyle!, ...change };
      next.fontWeight = fitWeight(next);
      // Alignment and underline are the layer's own; anything else steps away from the text style.
      const style = n.textStyleId ? styles.texts[n.textStyleId] : undefined;
      const loose: string[] = style ? looseOf(style) : [];
      const own = Object.keys(change).every((k) => k === 'align' || k === 'verticalAlign' || k === 'decoration' || k === 'textCase' || loose.includes(k));
      return { textStyle: next, runs: withoutKeys(n, Object.keys(change)), ...(own ? {} : { textStyleId: undefined }) };
    }, key);
  };
  /** "+2" on texts of different sizes makes each of them bigger by two, words with a size of their own included. */
  const stepText = (key: 'fontSize' | 'lineHeight' | 'letterSpacing', step: (v: number) => number) => actions.patch((n) => ({
    textStyle: { ...n.textStyle!, [key]: step(n.textStyle![key]) }, textStyleId: undefined,
    ...(key !== 'lineHeight' && n.runs ? { runs: n.runs.map((r) => (r.look[key] === undefined ? r : { ...r, look: { ...r.look, [key]: step(r.look[key]!) } })) } : {}),
  }));
  const read = <K extends keyof TextStyle>(key: K): Maybe<TextStyle[K]> => (looks && isRunKey(key)
    ? shared(looks, (l) => styleWith(nodes[0].textStyle!, l)[key])
    // A layer with several looks has no single value to show.
    : shared(isRunKey(key) ? nodes.flatMap((n) => piecesOf(n).map((p) => styleWith(n.textStyle!, p.look))) : nodes.map((n) => n.textStyle!), (st) => st[key]));
  const base = nodes[0].fills.filter((f) => f.visible);
  const runColor = looks && base.length === 1 && base[0].type === 'solid' ? shared(looks, (l) => l.color ?? (base[0] as SolidPaint).color) : null;
  const family = read('fontFamily');
  const font = family === MIXED ? undefined : findFont(family);
  const weights = font?.weights?.length && !font.variable
    ? font.weights
    : [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].filter((w) => !font || (w >= font.min && w <= font.max));
  const weightLabel = (w: number): string => (w >= 100 && w <= 1000 && w % 100 === 0 ? say(`w${w}` as StringKey) : String(w));
  const weight = read('fontWeight');
  const align = read('align');
  const vertical = read('verticalAlign');
  const decoration = read('decoration');
  const textCase = shared(nodes, (n) => n.textStyle?.textCase ?? 'none');
  const styles = useStore(editor.store, (st) => st.doc.styles);
  const allNodes = useStore(editor.store, (st) => st.doc.nodes);
  const contrast = useMemo(() => (nodes.length === 1 ? textContrast(editor.state.doc, nodes[0].id) : null), [editor, allNodes, nodes]);
  const fontsSeen = useStore(editor.store, (st) => st.fontsSeen);
  const missing = useMemo(() => [...new Set(nodes.slice(0, 40).flatMap((n) => (editor.missing?.(n) ?? '').split(' ').filter(Boolean)))].join(' '), [editor, nodes, fontsSeen]);
  const tooHigh = useMemo(() => Math.max(0, ...nodes.slice(0, 40).map((n) => (n.textResize === 'fixed' && !n.textStyle!.vertical && !n.textPath ? Math.round((editor.measure?.(n)?.height ?? 0) - n.height) : 0))), [editor, nodes, fontsSeen]);
  const fontsInFile = useCallback(() => {
    const count = new Map<string, number>();
    for (const n of Object.values(editor.state.doc.nodes)) if (n.textStyle) count.set(n.textStyle.fontFamily, (count.get(n.textStyle.fontFamily) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [editor]);
  return (
    <Section
      title={say('text')}
      action={contrast ? <ContrastPill contrast={contrast} say={say} /> : undefined}
    >
      {picked ? (
        <>
          <p className="de-hint">{say('pickedWords', { count: picked.end - picked.start })}</p>
          {runColor !== null && (
            <div className="de-paint-row">
              <button type="button" className="de-chip" aria-label={say('wordColor')} aria-expanded={!!anchor} style={{ background: runColor === MIXED ? 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' : runColor }}
                onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} />
              <HexField value={runColor === MIXED ? '' : runColor} label={say('wordColor')} onChange={(color) => applyLook(editor, nodes[0].id, { color })} />
            </div>
          )}
          {anchor && runColor !== null && (
            <Popover anchor={anchor} label={say('wordColor')} onClose={() => setAnchor(null)}>
              <ColorArea color={runColor === MIXED ? '#16161A' : runColor} opacity={1} used={used} solidOnly onChange={(color) => applyLook(editor, nodes[0].id, { color }, 'word-color')} />
            </Popover>
          )}
        </>
      ) : <TextStylePicker actions={actions} nodes={nodes} />}
      <FontPicker
        label={say('font')}
        value={family}
        mixedLabel={mixed}
        customFonts={customFonts}
        onUploadFont={onUploadFont}
        onDeleteFont={onDeleteFont}
        onChange={(fontFamily) => set({ fontFamily })}
        inFile={fontsInFile}
      />
      {missing && <p className="de-warn" role="status">{say('glyphsMissing', { signs: missing })}</p>}
      {tooHigh > 0 && (
        <p className="de-warn" role="status">
          {say('textCut', { px: tooHigh })} <button type="button" className="de-link" onClick={() => editor.edit((e) => { for (const n of nodes) { const size = editor.measure?.(n); if (n.textResize === 'fixed' && size && size.height > n.height) placeLocalBox(e, n.id, { x: 0, y: 0, width: n.width, height: Math.ceil(size.height) }); } })}>{say('textFitHeight')}</button>
        </p>
      )}
      <div className="de-grid">
        <SelectField label={say('weight')} value={weight === MIXED ? MIXED : String(weight)} mixedLabel={mixed}
          options={weights.map((w) => ({ value: String(w), label: weightLabel(w) }))} onChange={(w) => set({ fontWeight: Number(w) })} />
        <NumberField label={say('fontSize')} icon={<Type size={12} />} min={1} max={2000} value={read('fontSize')} mixedLabel={mixed} onChange={(fontSize) => set({ fontSize }, 'fontSize')} onEach={(step) => stepText('fontSize', step)} />
        <NumberField label={say('lineHeight')} icon={<FoldVertical size={13} />} min={0.5} max={5} step={0.05} value={read('lineHeight')} mixedLabel={mixed} onChange={(lineHeight) => set({ lineHeight }, 'lineHeight')} onEach={(step) => stepText('lineHeight', step)} />
        <NumberField label={say('letterSpacing')} icon={<Baseline size={13} />} min={-100} max={200} step={0.1} value={read('letterSpacing')} mixedLabel={mixed} onChange={(letterSpacing) => set({ letterSpacing }, 'letterSpacing')} onEach={(step) => stepText('letterSpacing', step)} />
      </div>
      <div className="de-buttons">
        <div role="group" aria-label={say('textLeft')}>
          <IconButton label={say('textLeft')} on={align === 'left'} onClick={() => set({ align: 'left' })}><AlignLeft size={15} /></IconButton>
          <IconButton label={say('textCenter')} on={align === 'center'} onClick={() => set({ align: 'center' })}><AlignCenter size={15} /></IconButton>
          <IconButton label={say('textRight')} on={align === 'right'} onClick={() => set({ align: 'right' })}><AlignRight size={15} /></IconButton>
        </div>
        <div role="group" aria-label={say('textTop')}>
          <IconButton label={say('textTop')} on={vertical === 'top'} onClick={() => set({ verticalAlign: 'top' })}><ArrowUpToLine size={15} /></IconButton>
          <IconButton label={say('textMiddle')} on={vertical === 'middle'} onClick={() => set({ verticalAlign: 'middle' })}><AlignCenterHorizontal size={15} /></IconButton>
          <IconButton label={say('textBottom')} on={vertical === 'bottom'} onClick={() => set({ verticalAlign: 'bottom' })}><ArrowDownToLine size={15} /></IconButton>
        </div>
        <div role="group" aria-label={say('font')}>
          <IconButton label={say('italic')} on={read('italic') === true} disabled={!!font && !hasItalic(font.name)} onClick={() => set({ italic: read('italic') !== true })}><Italic size={15} /></IconButton>
          <IconButton label={say('underline')} on={decoration === 'underline'} onClick={() => set({ decoration: decoration === 'underline' ? 'none' : 'underline' })}><Underline size={15} /></IconButton>
          <IconButton label={say('strike')} on={decoration === 'line-through'} onClick={() => set({ decoration: decoration === 'line-through' ? 'none' : 'line-through' })}><Strikethrough size={15} /></IconButton>
        </div>
      </div>
      {!picked && (
        <SelectField<TextCase>
          label={say('textCase')}
          value={textCase}
          mixedLabel={mixed}
          options={[
            { value: 'none', label: say('caseNone') },
            { value: 'upper', label: say('caseUpper') },
            { value: 'lower', label: say('caseLower') },
            { value: 'title', label: say('caseTitle') },
          ]}
          onChange={(next) => set({ textCase: next === 'none' ? undefined : next })}
        />
      )}
      <ParagraphControls actions={actions} nodes={nodes} say={say} range={nodes.length === 1 && editing === nodes[0].id ? range : null} />
      {!picked && nodes.length === 1 && <TextPathControls actions={actions} node={nodes[0]} say={say} />}
      {nodes.length === 1 && <TypeFeatures actions={actions} node={nodes[0]} picked={picked} say={say} />}
    </Section>
  );
}

/** How small a shape may be to carry words. Icons are full of shorter lines. */
const PATH_LEAST = 24;

function TextPathControls({ actions, node, say }: { actions: Actions; node: DesignNode; say: Say }) {
  const { store } = actions.editor;
  const on = node.textPath?.targetId;
  const target = useStore(store, (s) => (on ? s.doc.nodes[on] : undefined));
  const [picking, setPicking] = useState(false);
  /** Only looked up when the list is opened: a file can have hundreds of shapes. */
  const choices = (): PaletteCommand[] => {
    const { nodes } = actions.editor.state.doc;
    const page = pageOf(nodes, node.id);
    const inIcon = (id: string) => ancestorsOf(nodes, id).some((a) => nodes[a]?.icon);
    const targets = Object.values(nodes).filter((m) => m.id !== node.id && m.visible && isTextPathTarget(m) && Math.max(m.width, m.height) >= PATH_LEAST && !inIcon(m.id) && pageOf(nodes, m.id) === page);
    const near = (m: DesignNode) => Number(m.parentId !== node.parentId);
    const name = (id: string) => (nodes[id] ? layerName(nodes[id]) : actions.editor.state.doc.pages[id]?.name ?? '');
    return targets.sort((a, b) => near(a) - near(b)).map((m) => ({
      id: m.id, label: `${layerName(m)} (${Math.round(m.width)} × ${Math.round(m.height)})`, group: pathOf(nodes, m.id, name),
      run: () => actions.patch({ textPath: { targetId: m.id, offset: node.textPath?.offset ?? 0, align: node.textPath?.align ?? 'start', flip: node.textPath?.flip ?? false } }),
    }));
  };
  const cfg = node.textPath;
  const setCfg = (patch: Partial<NonNullable<DesignNode['textPath']>>, key?: string) => {
    if (!cfg) return;
    actions.patch({ textPath: { ...cfg, ...patch } }, key);
  };
  return (
    <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
      <div className="de-with-button">
        <button type="button" className="btn btn--secondary btn--sm" aria-haspopup="dialog" onClick={() => setPicking(true)}>{target ? say('pathOn', { name: layerName(target) }) : say('pathPick')}</button>
        {on && <button type="button" className="btn btn--secondary btn--sm" onClick={() => actions.patch({ textPath: undefined })}>{say('pathNone')}</button>}
      </div>
      {picking && createPortal(<CommandPalette commands={choices()} title={say('textOnPath')} hint={say('pathSearch')} onClose={() => setPicking(false)} />, document.body)}
      {cfg?.targetId && (
        <>
          <div className="de-with-button">
            <NumberField
              label={say('pathOffset')}
              icon={<Spline size={13} />}
              unit="%"
              min={0}
              max={100}
              places={0}
              value={Math.round((cfg.offset ?? 0) * 100)}
              mixedLabel=""
              onChange={(v) => setCfg({ offset: Math.max(0, Math.min(1, v / 100)) }, 'pathOffset')}
            />
            <IconButton label={say('pathFlip')} on={!!cfg.flip} onClick={() => setCfg({ flip: !cfg.flip })}>
              <FlipVertical2 size={14} />
            </IconButton>
          </div>
          <div className="de-buttons">
            <div role="group" aria-label={say('textOnPath')}>
              <IconButton label={say('pathStart')} on={cfg.align === 'start'} onClick={() => setCfg({ align: 'start' })}><AlignLeft size={14} /></IconButton>
              <IconButton label={say('pathCenter')} on={cfg.align === 'center'} onClick={() => setCfg({ align: 'center' })}><AlignCenter size={14} /></IconButton>
              <IconButton label={say('pathEnd')} on={cfg.align === 'end'} onClick={() => setCfg({ align: 'end' })}><AlignRight size={14} /></IconButton>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const samePaints = (a: Paint[], b: Paint[]) =>
  a === b || (a.length === b.length && a.every((p, i) => JSON.stringify({ ...p, id: 0 }) === JSON.stringify({ ...b[i], id: 0 })));

function Paints({ actions, nodes, field, title, add, say, onPickImage, onReplaceFrom, children }: Part & {
  field: 'fills' | 'strokes'; title: string; add: string; children?: React.ReactNode; onPickImage: Props['onPickImage']; onReplaceFrom?: Props['onReplaceFrom'];
}) {
  const [open, setOpen] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const list = nodes[0][field];
  const same = nodes.every((n) => samePaints(n[field], list));
  const images = useStore(actions.editor.store, (s) => s.doc.images);
  const topColor = (paints: Paint[]) => { const p = [...paints].reverse().find((q) => q.visible); return p?.type === 'solid' ? p.color : p?.type; };
  const set = (next: Paint[], key?: string) => actions.patch((n) => ({
    [field]: next,
    // A new color for the layer is meant for all of its words.
    ...(field === 'fills' && n.runs && topColor(next) !== topColor(n.fills) ? { runs: withoutKeys(n, ['color']) } : {}),
  }), key && `${field}${key}`);
  const ids = nodes.map((n) => n.id).join();
  const shownFor = useRef(ids);
  if (shownFor.current !== ids) { shownFor.current = ids; if (open) setOpen(null); }
  const current = open && same ? list[open.index] : undefined;
  const names = { solid: say('solid'), linear: say('linear'), radial: say('radial'), angular: say('angular'), diamond: say('diamond'), image: say('image'), noise: say('noise'), pattern: say('pattern') };
  return (
    <Section title={title} action={(
      <IconButton label={add} onClick={() => set([...(same ? list : []), newSolid(list.length && same ? '#16161A' : field === 'fills' ? '#D5CEBE' : '#16161A')])}><Plus size={15} /></IconButton>
    )}>
      {!same && <SharedColors actions={actions} nodes={nodes} field={field} say={say} />}
      {!same && <p className="de-hint">{say('mixedPaints')}</p>}
      {/* Front to back, like the layer list. */}
      {same && list.map((p, i) => ({ p, i })).reverse().map(({ p, i }) => (
        <div className="de-paint-row" key={p.id} data-off={!p.visible || undefined}>
          <button
            type="button" className="de-chip" aria-label={say('editColor', { name: title })} aria-expanded={open?.index === i} style={{ background: paintBackground(p) }}
            onClick={(e) => setOpen(open?.index === i ? null : { index: i, anchor: e.currentTarget })}
          />
          {p.type === 'solid'
            ? (p.style
              ? <LinkedColor actions={actions} paint={p} onUnlink={() => set(list.map((q, j) => (j === i ? { ...p, style: undefined } : q)))} />
              : <HexField value={p.color} label={say('hex')} onChange={(color, alpha) => set(list.map((q, j) => (j === i ? { ...p, color, ...(alpha === undefined ? {} : { opacity: alpha }) } : q)))} />)
            : <span className="de-paint-name">{p.type === 'image' ? images[p.imageId]?.name ?? names.image : names[p.type]}</span>}
          <NumberField label={say(field === 'fills' ? 'fillOpacity' : 'strokeOpacity')} icon="%" min={0} max={100} places={0} value={p.opacity * 100} mixedLabel=""
            onChange={(v) => set(list.map((q, j) => (j === i ? { ...q, opacity: v / 100 } : q)), `o${i}`)} />
          <IconButton label={say(p.visible ? 'hide' : 'show')} onClick={() => set(list.map((q, j) => (j === i ? { ...q, visible: !q.visible } : q)))}>
            {p.visible ? <Eye size={14} /> : <EyeOff size={14} />}
          </IconButton>
          <IconButton label={say('remove')} onClick={() => { setOpen(null); set(list.filter((_, j) => j !== i)); }}><Minus size={14} /></IconButton>
        </div>
      ))}
      {(same ? list.length > 0 : true) && children}
      {open && current && (
        <Popover anchor={open.anchor} label={title} onClose={() => setOpen(null)}>
          <PaintEditor
            key={open.index} editor={actions.editor} paint={current} nodeIds={nodes.map((n) => n.id)} allowImage={field === 'fills'}
            onChange={(p) => set(list.map((q, j) => (j === open.index ? p : q)), `p${open.index}`)}
            onPickImage={() => onPickImage((imageId) => set(list.map((q, j) => (j === open.index
              ? (q.type === 'pattern'
                ? { ...q, imageId, sourceFrameId: undefined }
                : q.type === 'image' ? { ...q, imageId }
                : { id: q.id, visible: q.visible, opacity: q.opacity, ...(q.blendMode ? { blendMode: q.blendMode } : {}), type: 'image', imageId, fit: 'fill', zoom: 1, panX: 0, panY: 0 })
              : q))))}
            box={nodes.length === 1 ? nodes[0] : undefined}
            onPickPhoto={onReplaceFrom && current.type === 'image' ? () => { setOpen(null); onReplaceFrom('photo'); } : undefined}
            onEditGradientOnCanvas={field === 'fills' && nodes.length === 1 && current.type === 'linear'
              ? () => { actions.editor.set({ editingGradient: { nodeId: nodes[0].id, fillIndex: open.index } }); setOpen(null); }
              : undefined}
            onEditCropOnCanvas={field === 'fills' && nodes.length === 1 && current.type === 'image'
              ? () => { actions.editor.set({ editingCrop: nodes[0].id, editingText: null, editingVector: null }); setOpen(null); }
              : undefined}
          />
          {list.length > 1 && open.index > 0 && (
            <label className="de-range">
              <span>{say('fillBlend')}</span>
              <SelectField<BlendMode> label={say('fillBlend')} value={current.blendMode ?? 'normal'} options={BLENDS.map(([value, key]) => ({ value, label: say(key) }))}
                onChange={(mode) => set(list.map((q, j) => (j === open.index ? { ...q, blendMode: mode === 'normal' ? undefined : mode } : q)))} />
            </label>
          )}
          {current.type === 'solid' && <ColorStylePicker actions={actions} paint={current} onChange={(p) => set(list.map((q, j) => (j === open.index ? p : q)), 'name-color')} />}
        </Popover>
      )}
    </Section>
  );
}

/** While layers differ: every color among them once, to change it wherever it is in the selection. */
function SharedColors({ actions, nodes, field, say }: Part & { field: 'fills' | 'strokes' }) {
  const colors = useMemo(() => {
    const found = new Map<string, { paint: SolidPaint; count: number }>();
    for (const n of nodes) for (const p of n[field]) if (p.type === 'solid') { const key = p.color.toUpperCase(); const old = found.get(key); if (old) old.count++; else found.set(key, { paint: p, count: 1 }); }
    return [...found.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12);
  }, [nodes, field]);
  if (!colors.length) return null;
  const swap = (from: string, color: string) => actions.patch((n) => ({ [field]: n[field].map((p) => (p.type === 'solid' && p.color.toUpperCase() === from ? { ...p, color, style: undefined, oklch: undefined } : p)) }), `shared-${field}`);
  return (
    <div className="de-fx" role="group" aria-label={say('sharedColors')}>
      {colors.map(([key, { count }], i) => <ColorRow key={i} editor={actions.editor} label={say('sharedColor', { count })} color={key} onChange={(color) => swap(key, color)} />)}
    </div>
  );
}

function StrokeSettings({ actions, nodes, say }: Part) {
  const mixed = say('mixed');
  const line = nodes.every((n) => n.type === 'line');
  const boxed = nodes.every((n) => n.type !== 'line' && n.type !== 'text');
  const perSideEligible = nodes.every((n) => n.type === 'rectangle' || n.type === 'frame');
  const [eachSide, setEachSide] = useState(() => nodes.some((n) => Boolean(n.strokeSides)));
  const sidesOpen = perSideEligible && (eachSide || nodes.some((n) => Boolean(n.strokeSides)));
  const setSide = (idx: number, val: number) => actions.patch((n) => {
    const cur: [number, number, number, number] = n.strokeSides
      ? [...n.strokeSides] as [number, number, number, number]
      : [n.strokeWidth, n.strokeWidth, n.strokeWidth, n.strokeWidth];
    cur[idx] = Math.max(0, val);
    return { strokeSides: cur, strokeWidth: Math.max(...cur) };
  }, `strokeSide${idx}`);
  return (
    <>
      <div className="de-grid">
        <div className="de-with-button">
          <NumberField
            label={say('strokeWidth')}
            icon={<Minus size={13} />}
            min={0}
            max={500}
            value={nodes.some((n) => n.strokeSides && !n.strokeSides.every((w) => w === n.strokeSides![0])) ? MIXED : shared(nodes, (n) => n.strokeWidth)}
            mixedLabel={mixed}
            onChange={(strokeWidth) => actions.patch({ strokeWidth, strokeSides: undefined }, 'strokeWidth')}
            onEach={(step) => actions.patch((n) => ({ strokeWidth: step(n.strokeWidth), ...(n.strokeSides ? { strokeSides: n.strokeSides.map(step) as DesignNode['strokeSides'] } : {}) }))}
          />
          {perSideEligible && (
            <IconButton
              label={say('strokeEachSide')}
              on={sidesOpen}
              onClick={() => {
                if (sidesOpen) {
                  setEachSide(false);
                  actions.patch((n) => ({ strokeSides: undefined, strokeWidth: n.strokeSides ? Math.max(...n.strokeSides) : n.strokeWidth }));
                } else {
                  setEachSide(true);
                  actions.patch((n) => ({ strokeSides: n.strokeSides ?? [n.strokeWidth, n.strokeWidth, n.strokeWidth, n.strokeWidth] }));
                }
              }}
            >
              <Scan size={14} />
            </IconButton>
          )}
        </div>
        {boxed && (
          <SelectField<StrokeAlign> label={say('strokeAlign')} value={shared(nodes, (n) => n.strokeAlign)} mixedLabel={mixed}
            options={[{ value: 'inside', label: say('inside') }, { value: 'center', label: say('center') }, { value: 'outside', label: say('outside') }]}
            onChange={(strokeAlign) => actions.patch({ strokeAlign })} />
        )}
        {(boxed || line) && <NumberField label={say('dash')} icon="- -" min={0} max={500} value={shared(nodes, (n) => n.strokeDash)} mixedLabel={mixed} onChange={(strokeDash) => actions.patch({ strokeDash }, 'dash')} />}
        {(boxed || line) && (
          <>
            <SelectField<StrokeCap>
              label={say('strokeCap')}
              value={shared(nodes, (n) => n.strokeCap ?? (n.type === 'vector' ? 'round' : 'butt'))}
              mixedLabel={mixed}
              options={[{ value: 'butt', label: say('capButt') }, { value: 'round', label: say('capRound') }, { value: 'square', label: say('capSquare') }]}
              onChange={(strokeCap) => actions.patch({ strokeCap })}
            />
            <SelectField<StrokeJoin>
              label={say('strokeJoin')}
              value={shared(nodes, (n) => n.strokeJoin ?? (n.type === 'vector' ? 'round' : 'miter'))}
              mixedLabel={mixed}
              options={[{ value: 'miter', label: say('joinMiter') }, { value: 'round', label: say('joinRound') }, { value: 'bevel', label: say('joinBevel') }]}
              onChange={(strokeJoin) => actions.patch({ strokeJoin })}
            />
          </>
        )}
        {line && (
          <div className="de-buttons">
            <div role="group" aria-label={say('arrow')}>
              <IconButton label={say('arrowStart')} on={nodes.every((n) => n.arrowStart)} onClick={() => actions.patch({ arrowStart: !nodes.every((n) => n.arrowStart) })}><ArrowLeft size={15} /></IconButton>
              <IconButton label={say('arrowEnd')} on={nodes.every((n) => n.arrowEnd)} onClick={() => actions.patch({ arrowEnd: !nodes.every((n) => n.arrowEnd) })}><ArrowRight size={15} /></IconButton>
            </div>
          </div>
        )}
      </div>
      {sidesOpen && (
        <div className="de-grid">
          <NumberField label={say('strokeTop')} icon={<ArrowUpToLine size={12} />} min={0} max={500} value={shared(nodes, (n) => (n.strokeSides ? n.strokeSides[0] : n.strokeWidth))} mixedLabel={mixed} onChange={(v) => setSide(0, v)} />
          <NumberField label={say('strokeRight')} icon={<ArrowRightToLine size={12} />} min={0} max={500} value={shared(nodes, (n) => (n.strokeSides ? n.strokeSides[1] : n.strokeWidth))} mixedLabel={mixed} onChange={(v) => setSide(1, v)} />
          <NumberField label={say('strokeBottom')} icon={<ArrowDownToLine size={12} />} min={0} max={500} value={shared(nodes, (n) => (n.strokeSides ? n.strokeSides[2] : n.strokeWidth))} mixedLabel={mixed} onChange={(v) => setSide(2, v)} />
          <NumberField label={say('strokeLeft')} icon={<ArrowLeftToLine size={12} />} min={0} max={500} value={shared(nodes, (n) => (n.strokeSides ? n.strokeSides[3] : n.strokeWidth))} mixedLabel={mixed} onChange={(v) => setSide(3, v)} />
        </div>
      )}
    </>
  );
}


/** Two overlapping squares; the filled part is what stays. */
function CombineIcon({ op }: { op: 'union' | 'subtract' | 'intersect' | 'exclude' }) {
  const back = 'M2 2h8v8H2z';
  const front = 'M6 6h8v8H6z';
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      {op === 'union' && <path d="M2 2h8v4h4v8H6v-4H2z" fill="currentColor" />}
      {op === 'subtract' && <><path d="M2 2h8v4H6v4H2z" fill="currentColor" /><path d={front} strokeDasharray="2 1.5" /></>}
      {op === 'intersect' && <><path d={back} /><path d={front} /><path d="M6 6h4v4H6z" fill="currentColor" /></>}
      {op === 'exclude' && <path d={`${back}${front}`} fill="currentColor" fillRule="evenodd" />}
    </svg>
  );
}

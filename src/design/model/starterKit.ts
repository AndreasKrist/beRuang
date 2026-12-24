import { createNode, newId, solid, type Edit } from './document.ts';
import { insertMoreKitItem, isMoreKit, MORE_KIT, type MoreKitId } from './starterKitMore.ts';
import type { DesignNode } from './types.ts';

/*
 * Built-in studio Starter UI Kit (Phase 2.15). Every item inserts real, editable Auto Layout
 * frames, components, and variants — zero flat bitmaps, 100% customizable.
 */

export type StarterKitId = MoreKitId | 'button-set' | 'chip' | 'input-field' | 'card' | 'navbar' | 'tab-bar' | 'badge' | 'dialog';

export interface StarterKitItem {
  id: StarterKitId;
  name: string;
  sizeLabel: string;
  category: 'Controls' | 'Layout' | 'Feedback' | 'Forms' | 'Tables' | 'Navigation' | 'Shop' | 'Phone';
}

export const STARTER_KIT_ITEMS: StarterKitItem[] = [
  { id: 'button-set', name: 'Button (3 Variants)', sizeLabel: 'Variants', category: 'Controls' },
  { id: 'chip', name: 'Chip (2 Variants)', sizeLabel: 'Variants', category: 'Controls' },
  { id: 'input-field', name: 'Text Input', sizeLabel: '280 × 70', category: 'Controls' },
  { id: 'badge', name: 'Status Badge', sizeLabel: 'Auto hug', category: 'Controls' },
  { id: 'card', name: 'Content Card', sizeLabel: '320 × 260', category: 'Layout' },
  { id: 'navbar', name: 'Top Navbar', sizeLabel: '960 × 68', category: 'Layout' },
  { id: 'tab-bar', name: 'Mobile Tab Bar', sizeLabel: '390 × 68', category: 'Layout' },
  { id: 'dialog', name: 'Modal Dialog', sizeLabel: '400 × 220', category: 'Feedback' },
  ...MORE_KIT,
];

function insertText(
  edit: Edit,
  parentId: string,
  order: string,
  text: string,
  opts: { size?: number; weight?: number; color?: string; name?: string; width?: number; fillX?: boolean } = {},
): DesignNode {
  return edit.insert(createNode('text', {
    parentId,
    order,
    name: opts.name ?? text.slice(0, 24),
    text,
    width: opts.width ?? Math.max(40, text.length * (opts.size ?? 14) * 0.6),
    height: Math.round((opts.size ?? 14) * 1.4),
    fills: [solid(opts.color ?? '#16161A')],
    textResize: opts.fillX ? 'auto-height' : 'auto-width',
    ...(opts.fillX ? { sizeX: 'fill' as const } : {}),
    textStyle: {
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: opts.weight ?? 500,
      fontSize: opts.size ?? 14,
      lineHeight: 1.4,
      letterSpacing: 0,
      align: 'left',
      verticalAlign: 'top',
      italic: false,
      decoration: 'none',
    },
  }));
}

/** Inserts a Starter UI Kit component/pattern at (x, y) inside `parentId` and returns its root node id. */
export function insertStarterKitItem(edit: Edit, kitId: StarterKitId, parentId: string, x: number, y: number, lang = 'en'): string {
  if (isMoreKit(kitId)) return insertMoreKitItem(edit, kitId, parentId, x, y, lang);
  const order = edit.topOrder(parentId);

  if (kitId === 'button-set' || kitId === 'chip') {
    const chip = kitId === 'chip';
    const set = edit.insert(createNode('frame', {
      parentId,
      order,
      name: chip ? 'Chip' : 'Button',
      x,
      y,
      width: 390,
      height: 84,
      variantSet: true,
      fills: [solid('#FAF7F0')],
      strokes: [solid('#2653F5')],
      strokeWidth: 1,
      strokeDash: 4,
      radius: [12, 12, 12, 12],
      layout: { direction: 'row', gap: 16, padding: [20, 20, 20, 20], justify: 'start', align: 'center', wrap: false },
      sizeX: 'hug',
      sizeY: 'hug',
    }));
    const specs = chip ? [
      { label: 'Default', bg: '#FFFFFF', text: '#16161A', border: '#D5CEBE' },
      { label: 'Selected', bg: '#16161A', text: '#FFFFFF', border: '#16161A' },
    ] : [
      { label: 'Primary', bg: '#2653F5', text: '#FFFFFF', border: null },
      { label: 'Secondary', bg: '#FFFFFF', text: '#16161A', border: '#16161A' },
      { label: 'Ghost', bg: null, text: '#2653F5', border: null },
    ];
    specs.forEach((sp, i) => {
      const btn = edit.insert(createNode('frame', {
        parentId: set.id,
        order: String.fromCharCode(65 + i),
        name: `${chip ? 'Chip' : 'Button'} / ${sp.label}`,
        width: chip ? 76 : 112,
        height: chip ? 32 : 42,
        component: true,
        variant: { [chip ? 'State' : 'Variant']: sp.label },
        fills: sp.bg ? [solid(sp.bg)] : [],
        strokes: sp.border ? [solid(sp.border)] : [],
        strokeWidth: sp.border ? 1.5 : 0,
        radius: chip ? [999, 999, 999, 999] : [10, 10, 10, 10],
        layout: { direction: 'row', gap: chip ? 6 : 8, padding: chip ? [6, 14, 6, 14] : [10, 18, 10, 18], justify: 'center', align: 'center', wrap: false },
        sizeX: 'hug',
        sizeY: 'hug',
      }));
      insertText(edit, btn.id, 'A', chip ? 'Chip' : sp.label, { size: chip ? 13 : 14, weight: 600, color: sp.text, name: 'Label' });
    });
    return set.id;
  }

  if (kitId === 'input-field') {
    const root = edit.insert(createNode('frame', {
      parentId,
      order,
      name: 'Input Field',
      x,
      y,
      width: 280,
      height: 70,
      component: true,
      fills: [],
      layout: { direction: 'column', gap: 6, padding: [0, 0, 0, 0], justify: 'start', align: 'start', wrap: false },
      sizeY: 'hug',
    }));
    insertText(edit, root.id, 'A', 'Email address', { size: 13, weight: 600, color: '#16161A', name: 'Label' });
    const box = edit.insert(createNode('frame', {
      parentId: root.id,
      order: 'B',
      name: 'Field Box',
      width: 280,
      height: 42,
      sizeX: 'fill',
      fills: [solid('#FFFFFF')],
      strokes: [solid('#D5CEBE')],
      strokeWidth: 1.5,
      radius: [10, 10, 10, 10],
      layout: { direction: 'row', gap: 8, padding: [10, 12, 10, 12], justify: 'start', align: 'center', wrap: false },
    }));
    insertText(edit, box.id, 'A', 'you@studio.com', { size: 14, weight: 400, color: '#78746A', name: 'Placeholder' });
    return root.id;
  }

  if (kitId === 'badge') {
    const badge = edit.insert(createNode('frame', {
      parentId,
      order,
      name: 'Badge',
      x,
      y,
      width: 88,
      height: 28,
      component: true,
      fills: [solid('#E6F7F0')],
      strokes: [solid('#14B87A')],
      strokeWidth: 1,
      radius: [999, 999, 999, 999],
      layout: { direction: 'row', gap: 6, padding: [4, 12, 4, 12], justify: 'center', align: 'center', wrap: false },
      sizeX: 'hug',
      sizeY: 'hug',
    }));
    edit.insert(createNode('ellipse', {
      parentId: badge.id, order: 'A', name: 'Dot', width: 7, height: 7, fills: [solid('#14B87A')],
    }));
    insertText(edit, badge.id, 'B', 'Active', { size: 12, weight: 600, color: '#0B8A5A', name: 'Label' });
    return badge.id;
  }

  if (kitId === 'card') {
    const card = edit.insert(createNode('frame', {
      parentId,
      order,
      name: 'Card',
      x,
      y,
      width: 320,
      height: 260,
      component: true,
      fills: [solid('#FFFFFF')],
      strokes: [solid('#16161A')],
      strokeWidth: 1.5,
      radius: [16, 16, 16, 16],
      effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: '#16161A', opacity: 0.1, x: 0, y: 6, blur: 18 }],
      layout: { direction: 'column', gap: 14, padding: [20, 20, 20, 20], justify: 'start', align: 'start', wrap: false },
      sizeY: 'hug',
    }));
    edit.insert(createNode('rectangle', {
      parentId: card.id, order: 'A', name: 'Media', width: 280, height: 112, sizeX: 'fill',
      fills: [solid('#EFEAE0')], radius: [10, 10, 10, 10],
    }));
    insertText(edit, card.id, 'B', 'Studio Card Title', { size: 18, weight: 700, color: '#16161A', name: 'Title', fillX: true, width: 280 });
    insertText(edit, card.id, 'C', 'Clean auto-layout card ready for your copy, image, and button styles.', { size: 13, weight: 400, color: '#5F5B53', name: 'Description', fillX: true, width: 280 });
    const cta = edit.insert(createNode('frame', {
      parentId: card.id, order: 'D', name: 'CTA Button', width: 120, height: 36,
      fills: [solid('#2653F5')], radius: [8, 8, 8, 8],
      layout: { direction: 'row', gap: 6, padding: [8, 14, 8, 14], justify: 'center', align: 'center', wrap: false },
      sizeX: 'hug', sizeY: 'hug',
    }));
    insertText(edit, cta.id, 'A', 'Learn more', { size: 13, weight: 600, color: '#FFFFFF', name: 'Label' });
    return card.id;
  }

  if (kitId === 'navbar') {
    const bar = edit.insert(createNode('frame', {
      parentId,
      order,
      name: 'Top Navbar',
      x,
      y,
      width: 960,
      height: 68,
      component: true,
      fills: [solid('#FAF7F0')],
      strokes: [solid('#E2DDD2')],
      strokeWidth: 1,
      layout: { direction: 'row', gap: 24, padding: [14, 28, 14, 28], justify: 'between', align: 'center', wrap: false },
    }));
    insertText(edit, bar.id, 'A', 'beRuang', { size: 18, weight: 700, color: '#16161A', name: 'Brand' });
    const links = edit.insert(createNode('frame', {
      parentId: bar.id, order: 'B', name: 'Nav Links', width: 260, height: 24, fills: [],
      layout: { direction: 'row', gap: 24, padding: [0, 0, 0, 0], justify: 'center', align: 'center', wrap: false },
      sizeX: 'hug', sizeY: 'hug',
    }));
    ['Features', 'Templates', 'Pricing'].forEach((label, i) => insertText(edit, links.id, String.fromCharCode(65 + i), label, { size: 14, weight: 500, color: '#4A4740' }));
    const cta = edit.insert(createNode('frame', {
      parentId: bar.id, order: 'C', name: 'Get Started', width: 112, height: 38, fills: [solid('#2653F5')], radius: [9, 9, 9, 9],
      layout: { direction: 'row', gap: 6, padding: [8, 16, 8, 16], justify: 'center', align: 'center', wrap: false },
      sizeX: 'hug', sizeY: 'hug',
    }));
    insertText(edit, cta.id, 'A', 'Get started', { size: 13, weight: 600, color: '#FFFFFF' });
    return bar.id;
  }

  if (kitId === 'tab-bar') {
    const bar = edit.insert(createNode('frame', {
      parentId,
      order,
      name: 'Mobile Tab Bar',
      x,
      y,
      width: 390,
      height: 68,
      component: true,
      fills: [solid('#FFFFFF')],
      strokes: [solid('#E2DDD2')],
      strokeWidth: 1,
      layout: { direction: 'row', gap: 8, padding: [10, 16, 10, 16], justify: 'between', align: 'center', wrap: false },
    }));
    ['Home', 'Explore', 'Saved', 'Profile'].forEach((label, i) => {
      const tab = edit.insert(createNode('frame', {
        parentId: bar.id, order: String.fromCharCode(65 + i), name: `Tab / ${label}`, width: 72, height: 44, fills: [],
        layout: { direction: 'column', gap: 4, padding: [4, 8, 4, 8], justify: 'center', align: 'center', wrap: false },
        sizeX: 'hug', sizeY: 'hug',
      }));
      edit.insert(createNode('rectangle', {
        parentId: tab.id, order: 'A', name: 'Icon', width: 18, height: 18, radius: [5, 5, 5, 5],
        fills: [solid(i === 0 ? '#2653F5' : '#A09B8E')],
      }));
      insertText(edit, tab.id, 'B', label, { size: 11, weight: i === 0 ? 700 : 500, color: i === 0 ? '#2653F5' : '#6A665E' });
    });
    return bar.id;
  }

  // Modal dialog
  const dialog = edit.insert(createNode('frame', {
    parentId,
    order,
    name: 'Modal Dialog',
    x,
    y,
    width: 400,
    height: 210,
    component: true,
    fills: [solid('#FFFFFF')],
    strokes: [solid('#16161A')],
    strokeWidth: 1.5,
    radius: [18, 18, 18, 18],
    effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: '#16161A', opacity: 0.18, x: 0, y: 12, blur: 32 }],
    layout: { direction: 'column', gap: 14, padding: [24, 24, 24, 24], justify: 'start', align: 'start', wrap: false },
    sizeY: 'hug',
  }));
  insertText(edit, dialog.id, 'A', 'Publish changes?', { size: 18, weight: 700, color: '#16161A', fillX: true, width: 352 });
  insertText(edit, dialog.id, 'B', 'Your updated tokens and components will be available across every design in this space.', { size: 14, weight: 400, color: '#5F5B53', fillX: true, width: 352 });
  const row = edit.insert(createNode('frame', {
    parentId: dialog.id, order: 'C', name: 'Actions', width: 352, height: 40, sizeX: 'fill', fills: [],
    layout: { direction: 'row', gap: 10, padding: [6, 0, 0, 0], justify: 'end', align: 'center', wrap: false },
    sizeY: 'hug',
  }));
  const cancel = edit.insert(createNode('frame', {
    parentId: row.id, order: 'A', name: 'Cancel', width: 84, height: 38, fills: [solid('#FAF7F0')], strokes: [solid('#D5CEBE')], strokeWidth: 1, radius: [9, 9, 9, 9],
    layout: { direction: 'row', gap: 6, padding: [8, 16, 8, 16], justify: 'center', align: 'center', wrap: false }, sizeX: 'hug', sizeY: 'hug',
  }));
  insertText(edit, cancel.id, 'A', 'Cancel', { size: 13, weight: 600, color: '#16161A' });
  const confirm = edit.insert(createNode('frame', {
    parentId: row.id, order: 'B', name: 'Confirm', width: 96, height: 38, fills: [solid('#2653F5')], radius: [9, 9, 9, 9],
    layout: { direction: 'row', gap: 6, padding: [8, 16, 8, 16], justify: 'center', align: 'center', wrap: false }, sizeX: 'hug', sizeY: 'hug',
  }));
  insertText(edit, confirm.id, 'A', 'Publish', { size: 13, weight: 600, color: '#FFFFFF' });
  return dialog.id;
}

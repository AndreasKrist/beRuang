import { fill } from '../i18n/fill';
import { getLanguage, useLanguage } from '../i18n/translations';
import type { StarterKitId } from './model/starterKit';
import { tables, type StringKey } from './words';

export type { StringKey };
export type Say = (key: StringKey, vars?: Record<string, string | number>) => string;

export function useSay(): Say {
  const [lang] = useLanguage();
  return SAY[lang];
}
/** One function for each language, so what gets it as a prop isn't drawn again for nothing. */
const sayIn = (table: Record<StringKey, string>): Say => (key, vars) => fill(table[key], vars);
const SAY = Object.fromEntries(Object.entries(tables).map(([lang, table]) => [lang, sayIn(table)])) as Record<keyof typeof tables, Say>;

/** Names that beRuang gives by itself. They are stored in English, so a shared design has the same names for everyone. */
const GIVEN_NAMES: Record<string, StringKey> = {
  Frame: 'frame', Group: 'group', Rectangle: 'rectangle', Ellipse: 'ellipse', Polygon: 'polygon', Star: 'star',
  Line: 'line', Arrow: 'arrow', Text: 'text', Image: 'image', Vector: 'vector', Pencil: 'pencil', Brush: 'brush',
  Code: 'qrCode', Key: 'keyName', Value: 'valueName', Point: 'pointName', Grid: 'gridLineName', Total: 'totalName', Screen: 'screenName',
  Person: 'personName', Body: 'peepBody', Hair: 'peepHair', Face: 'peepFace', Beard: 'peepBeard', Glasses: 'peepGlasses', Fill: 'fill',
  Union: 'union', Subtract: 'subtract', Intersect: 'intersect', Exclude: 'exclude',
  Component: 'component', Mask: 'maskName', Light: 'modeLight', Dark: 'modeDark', Label: 'propLabel',
  Radius: 'radiusName', Space: 'spaceName', Shadow: 'shadowName', Visible: 'visibleName', Snapshot: 'snapshotName',
};

/** A layer, mode or token name as people read it: translated while it is still the one we gave it. */
export function shownName(name: string): string {
  if (getLanguage() === 'en') return name;
  const table = tables[getLanguage()];
  const own = /^(.+?)( \d+)?$/.exec(name);
  const key = own ? GIVEN_NAMES[own[1]] : undefined;
  if (key) return table[key] + (own![2] ?? '');
  const show = /^Show (.+)$/.exec(name);
  if (show) return fill(table.showNamed, { name: shownName(show[1]) });
  // Parts of a chart: "Jan label", "Jan key".
  const part = /^(.+) (label|key|value|point)$/.exec(name);
  if (part) return `${table[({ label: 'propLabel', key: 'keyName', value: 'valueName', point: 'pointName' } as const)[part[2] as 'label']]} ${part[1]}`;
  const grid = /^Grid (-?[\d.]+[kMB]?)$/.exec(name);
  if (grid) return `${table.gridLineName} ${grid[1]}`;
  const stroke = /^(.+) \(Stroke\)$/.exec(name);
  return stroke ? `${shownName(stroke[1])} (${table.stroke})` : name;
}

/** The line under a kit item: a size, or in words how it sizes itself. */
export const kitSize = (label: string, say: Say): string => (label === 'Variants' ? say('kitVariants') : label === 'Auto hug' ? say('kitHug') : label);

export const KIT_NAMES: Record<StarterKitId, StringKey> = {
  'button-set': 'kitButton', chip: 'kitChip', 'input-field': 'kitInput', badge: 'kitBadge', card: 'kitCard', navbar: 'kitNavbar', 'tab-bar': 'kitTabBar', dialog: 'kitDialog',
  'checkbox': 'kitCheckbox', 'radio': 'kitRadio', 'switch': 'kitSwitch', 'select': 'kitSelect', 'search-bar': 'kitSearchBar', 'login-form': 'kitLoginForm', 'contact-form': 'kitContactForm', 'data-table': 'kitDataTable', 'pagination': 'kitPagination', 'breadcrumb': 'kitBreadcrumb', 'sidebar': 'kitSidebar', 'footer': 'kitFooter', 'product-card': 'kitProductCard', 'product-grid': 'kitProductGrid', 'pricing-card': 'kitPricingCard', 'toast': 'kitToast', 'mobile-header': 'kitMobileHeader', 'mobile-list': 'kitMobileList',
};

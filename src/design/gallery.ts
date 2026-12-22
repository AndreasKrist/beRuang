import { extractFrameTemplate, type DesignTemplate } from './model/templates';
import { childrenOf, createNode, parseDocument, solid } from './model/document';
import type { DesignNode, PrintSettings, TextRun } from './model/types';
import list from './templates/index.json';

/*
 * The templates that come with the editor. They are files in the app, not in anyone's account, so they
 * never count toward a plan. Made by design/templates/build.mjs.
 */

export interface GalleryEntry { id: string; category: string; en: string; idn: string; width: number; height: number }
export const GALLERY = list as GalleryEntry[];
export const GALLERY_CATEGORIES = [...new Set(GALLERY.map((t) => t.category))];

interface TemplateFile { doc: unknown; id: Record<string, string>; runs?: Record<string, TextRun[]> }
const files = import.meta.glob<TemplateFile>(['./templates/*.json', '!./templates/index.json'], { import: 'default' });
const thumbs = import.meta.glob<string>('./templates/thumbs/*.webp', { query: '?url', import: 'default', eager: true });

export const galleryThumb = (id: string, lang: string): string | undefined =>
  (lang === 'id' ? thumbs[`./templates/thumbs/${id}.id.webp`] : undefined) ?? thumbs[`./templates/thumbs/${id}.webp`];

/** Opens a template in the person's language, ready to insert or to start a design with. */
export async function loadTemplate(id: string, lang: string): Promise<DesignTemplate> {
  const entry = GALLERY.find((t) => t.id === id);
  const load = files[`./templates/${id}.json`];
  if (!entry || !load) throw new Error('no-template');
  const file = await load();
  const doc = parseDocument(file.doc);
  if (lang === 'id') {
    for (const [nodeId, text] of Object.entries(file.id)) {
      const n: DesignNode | undefined = doc.nodes[nodeId];
      if (n) doc.nodes[nodeId] = { ...n, text, runs: file.runs?.[nodeId] };
    }
  }
  const root = childrenOf(doc.nodes, Object.keys(doc.pages)[0])[0];
  return extractFrameTemplate(doc, root.id, lang === 'id' ? entry.idn : entry.en)!;
}

/** Templates that match every word, in either language. */
export function findTemplates(query: string, category: string | null): GalleryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return GALLERY.filter((t) => (!category || t.category === category) && words.every((w) => `${t.en} ${t.idn} ${t.category}`.toLowerCase().includes(w)));
}

/** One empty frame, so a ready-made size opens like any template. */
export function blankTemplate(name: string, width: number, height: number, print?: PrintSettings): DesignTemplate {
  return { id: 'blank', name, width, height, nodes: [createNode('frame', { parentId: '', order: 'V', name, width, height, fills: [solid('#FFFFFF')], ...(print ? { print } : {}) })], images: [], createdAt: 0, updatedAt: 0 };
}

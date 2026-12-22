import { loadTemplate } from './gallery';
import { createDocument, Edit, newId } from './model/document';
import { insertTemplate } from './model/templates';
import type { DesignDocument } from './model/types';

/*
 * Designs to look around in, for a space that has none yet: a few templates that belong together, side by
 * side in one file. They only become a design of yours, and count as one, when you open them.
 */
export interface ExampleDesign { id: string; en: string; idn: string; templates: string[]; /** Screens that lead to each other when played. */ flow?: boolean }
export const EXAMPLES: ExampleDesign[] = [
  { id: 'cafe', en: 'Example: a small café', idn: 'Contoh: kafe kecil', templates: ['menu-cafe', 'ig-coffee', 'story-photo', 'card-photo'] },
  { id: 'app', en: 'Example: a phone app', idn: 'Contoh: aplikasi ponsel', templates: ['app-onboarding', 'app-detail', 'app-home'], flow: true },
  { id: 'event', en: 'Example: an event', idn: 'Contoh: sebuah acara', templates: ['poster-music', 'story-event', 'yt-tutorial', 'invite-house'] },
];

export async function buildExample(example: ExampleDesign, lang: string, pageName: string): Promise<DesignDocument> {
  const list = await Promise.all(example.templates.map((id) => loadTemplate(id, lang)));
  const base = createDocument(lang === 'id' ? example.idn : example.en, undefined, pageName);
  const page = Object.keys(base.pages)[0];
  const edit = new Edit(base);
  let x = 0;
  const frames = list.map((t) => { const id = insertTemplate(edit, t, page, x, 0)!; x += t.width + 80; return id; });
  if (example.flow) frames.forEach((id, i) => edit.patch(id, { interactions: [{ id: newId(), trigger: 'click', action: 'navigate', targetFrameId: frames[(i + 1) % frames.length], transition: 'slide-left' }] }));
  return edit.finish();
}

import type { Edit } from './model/document';
import { addFigma, imageRefs, type FigmaResult, type FNode } from './model/figmaLayers';
import type { DesignDocument, DesignImage, Point } from './model/types';
import { loadLinkedImage } from './engine/svgImport';

/*
 * Fetches a Figma file for the person who pasted its link. Their token goes from this page straight to Figma,
 * in a header of these requests, and nowhere else: not to our server, not into storage, not into a message.
 */

const API = 'https://api.figma.com/v1';
export interface FigmaLink { key: string; node: string | null }

/** The file and layer a link points at. Null when it isn't a link to a Figma file. */
export function readFigmaLink(text: string): FigmaLink | null {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { return null; }
  if (!/(^|\.)figma\.com$/i.test(url.hostname)) return null;
  const m = /^\/(?:file|design|proto|board|slides|make)\/([A-Za-z0-9]{10,})(?:\/branch\/([A-Za-z0-9]{10,}))?/.exec(url.pathname);
  if (!m) return null;
  const node = url.searchParams.get('node-id')?.replace(/-/g, ':') ?? null;
  return { key: m[2] ?? m[1], node: node && /^I?\d+:\d+(;\d+:\d+)*$/.test(node) ? node : null };
}

export type FigmaProblem = 'figToken' | 'figNotFound' | 'figBusy' | 'figOffline' | 'figTooBig' | 'figEmpty';
export class FigmaError extends Error { readonly problem: FigmaProblem; constructor(problem: FigmaProblem) { super(problem); this.problem = problem; } }

async function ask<T>(path: string, token: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { headers: { 'X-Figma-Token': token }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  } catch { throw new FigmaError('figOffline'); }
  if (res.status === 403 || res.status === 401) throw new FigmaError('figToken');
  if (res.status === 404) throw new FigmaError('figNotFound');
  if (res.status === 429) throw new FigmaError('figBusy');
  if (!res.ok) throw new FigmaError(res.status === 400 || res.status >= 500 ? 'figTooBig' : 'figOffline');
  return await res.json() as T;
}

export interface FigmaPage { id: string; name: string }
/** What there is to choose from: the pages of a file. */
export async function figmaPages(link: FigmaLink, token: string): Promise<{ name: string; pages: FigmaPage[] }> {
  const file = await ask<{ name: string; document: FNode }>(`/files/${link.key}?depth=1`, token);
  return { name: file.name, pages: (file.document.children ?? []).filter((p) => p.type === 'CANVAS').map((p) => ({ id: p.id, name: p.name ?? 'Page' })) };
}

export interface FigmaImportOptions { ids: string[]; pageId: string; at: Point; measure?: Edit['measure']; addImage: (file: File) => Promise<DesignImage | null>; onStep?: (step: 'layers' | 'pictures', done: number, of: number) => void }
/** Fetches pages or single layers and adds them. Several pages become pages of their own. */
export async function importFigma(link: FigmaLink, token: string, doc: () => DesignDocument, options: FigmaImportOptions): Promise<FigmaResult> {
  const roots: { page: string; nodes: FNode[] }[] = [];
  let whole = false;
  for (const [i, id] of options.ids.entries()) {
    options.onStep?.('layers', i, options.ids.length);
    const { nodes } = await ask<{ nodes: Record<string, { document: FNode } | null> }>(`/files/${link.key}/nodes?ids=${encodeURIComponent(id)}&geometry=paths`, token);
    const node = nodes[id]?.document;
    if (!node) continue;
    if (node.type === 'CANVAS') { whole = true; roots.push({ page: node.name ?? 'Page', nodes: node.children ?? [] }); } else roots.push({ page: node.name ?? 'Layer', nodes: [node] });
  }
  const all = roots.flatMap((r) => r.nodes);
  if (!all.length) throw new FigmaError('figEmpty');
  const wanted = imageRefs(all).slice(0, 150);
  const images = new Map<string, DesignImage>();
  if (wanted.length) {
    const { meta } = await ask<{ meta?: { images?: Record<string, string> } }>(`/files/${link.key}/images`, token).catch((): { meta?: { images?: Record<string, string> } } => ({}));
    let done = 0;
    const next = async (): Promise<void> => {
      for (let ref = wanted.shift(); ref; ref = wanted.shift()) {
        const url = meta?.images?.[ref];
        // The pictures lie at an address of their own that needs no token, so it doesn't get one.
        const blob = url && /^https:\/\//.test(url) ? await loadLinkedImage(url).catch(() => null) : null;
        const image = blob && await options.addImage(new File([blob], `figma-${done + 1}.png`, { type: 'image/png' })).catch(() => null);
        if (image) images.set(ref, image);
        options.onStep?.('pictures', ++done, done + wanted.length);
      }
    };
    await Promise.all([next(), next(), next()]);
  }
  return addFigma(doc(), { roots }, { images, pageId: options.pageId, at: options.at, pages: whole && roots.length > 1, measure: options.measure });
}

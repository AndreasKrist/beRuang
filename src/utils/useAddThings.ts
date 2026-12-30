import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { CanvasItem, ShowToast } from '../types/workspace';
import { useT } from '../i18n/translations';
import { friendlyError } from './friendlyError';
import { extractPaletteFromFile } from './colorPalette';
import { parseSocialEmbed, type LinkPreviewMetadata } from './linkPreview';
import { readUrl } from './safeUrl';

type Box = { x: number; y: number; width: number; height: number };
export type Place = (width: number, height: number, justPlaced: Box[]) => { x: number; y: number };

function isPicture(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(false), 5000);
    const answer = (ok: boolean) => {
      window.clearTimeout(timer);
      resolve(ok);
    };
    img.referrerPolicy = 'no-referrer';
    img.onload = () => answer(true);
    img.onerror = () => answer(false);
    img.src = url;
  });
}

/** A link card with what was found out about its address. */
const withPreview = (card: CanvasItem, meta: LinkPreviewMetadata, keepTitle: boolean): CanvasItem => ({
  ...card,
  title: keepTitle ? card.title : meta.title || card.title,
  imageUrl: meta.thumbnailUrl || card.imageUrl,
  sourceLabel: meta.author || card.sourceLabel,
  metaJson: meta.description ? JSON.stringify({ description: meta.description }) : card.metaJson,
  height: meta.thumbnailUrl && card.height < 260 ? 270 : card.height,
});

/**
 * Claude only saves the address of a link: the server never opens it for a connected program. So the app looks it up,
 * the first time someone sees the card, the same way as for a link they add themselves.
 */
export function useLinkPreviews(cards: CanvasItem[]) {
  const { updateCanvasItem, fetchLinkPreview } = useWorkspace();
  const tried = useRef(new Set<string>());
  const latest = useRef(cards);
  latest.current = cards;
  const wanted = cards.filter((c) => c.kind === 'link' && c.byClaude && c.linkUrl && !c.metaJson && !c.imageUrl && !c.sourceLabel && !tried.current.has(c.id)).slice(0, 6);
  const key = wanted.map((c) => c.id).join();
  useEffect(() => {
    if (!key || !navigator.onLine) return;
    for (const { id, linkUrl } of wanted) {
      tried.current.add(id);
      void fetchLinkPreview(linkUrl!).then((meta) => {
        const card = latest.current.find((c) => c.id === id);
        if (!card) return;
        const found = withPreview(card, meta, card.title !== new URL(linkUrl!).hostname.replace(/^www\./, ''));
        // Something is always written down, so that an address that says nothing isn't asked again on every visit.
        updateCanvasItem({ ...found, metaJson: found.metaJson ?? '{}' });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

const looksLikePhoto = (file: File) => file.type.startsWith('image/') || /\.hei[cf]$/i.test(file.name);

/** Adds photos and links the same way on the canvas and the board. */
export function useAddThings(spaceId: string, place: Place, onToast: ShowToast) {
  const { addCanvasItem, updateCanvasItem, uploadMoodboardImage, fetchLinkPreview } = useWorkspace();
  const tr = useT();
  const [busy, setBusy] = useState(false);

  const addPhotos = async (picked: Iterable<File>): Promise<CanvasItem[]> => {
    const files = Array.from(picked);
    const photos = files.filter(looksLikePhoto);
    if (!photos.length) {
      if (files.length) onToast(tr('board.onlyPhotos'));
      return [];
    }
    setBusy(true);
    const added: CanvasItem[] = [];
    let problem = '';
    for (const file of photos) {
      try {
        const [photo, swatches] = await Promise.all([
          uploadMoodboardImage(file),
          extractPaletteFromFile(file, 5),
        ]);
        const width = 280;
        const height = Math.min(420, Math.max(210, Math.round(width * photo.height / Math.max(1, photo.width)) + 64));
        added.push(addCanvasItem({
          spaceId, kind: 'image', ...place(width, height, added), width, height, tone: 'paper',
          title: '', content: '',
          imageUrl: photo.imageUrl, storageId: photo.storageId,
          originalSizeBytes: photo.originalSizeBytes, fileName: photo.fileName,
          swatches: swatches.length > 0 ? swatches : undefined,
          tags: [],
        }));
      } catch (err) {
        problem = friendlyError(err, tr('board.addFailed', { name: file.name }));
      }
    }
    setBusy(false);
    if (problem) onToast(added.length ? `${tr('board.addedOf', { count: added.length, total: photos.length })} ${problem}` : problem);
    else onToast(added.length === 1 ? tr('board.photoAdded') : tr('board.photosAdded', { count: added.length }));
    return added;
  };

  /** Shows the picture when the address is one, otherwise keeps it as a link. */
  const addLink = async (raw: string, title = ''): Promise<CanvasItem | null> => {
    const url = readUrl(raw);
    if (!url) {
      onToast(tr('board.invalidUrl'));
      return null;
    }
    setBusy(true);
    const picture = await isPicture(url);
    setBusy(false);
    const parsed = parseSocialEmbed(url);
    const instantThumb = parsed?.instantThumbnailUrl;
    const [width, height] = picture ? [280, 310] : [296, instantThumb ? 270 : 210];
    const site = parsed?.label || new URL(url).hostname.replace(/^www\./, '');
    const card = addCanvasItem({
      spaceId, ...place(width, height, []), width, height, title: title.trim() || site, tags: [],
      ...(picture
        ? { kind: 'image' as const, tone: 'paper' as const, content: '', imageUrl: url }
        : {
            kind: 'link' as const,
            tone: 'orchid' as const,
            content: url,
            linkUrl: url,
            imageUrl: instantThumb,
          }),
    });
    if (!picture) {
      void fetchLinkPreview(url).then((meta) => {
        if (!meta.title && !meta.thumbnailUrl && !meta.author && !meta.description) return;
        updateCanvasItem(withPreview(card, meta, Boolean(title.trim())));
      });
    }
    onToast(picture ? tr('board.pictureAdded') : tr('board.linkAdded'));
    return card;
  };

  return { busy, addPhotos, addLink };
}

/** Ctrl+V anywhere on the page, as long as nobody is typing in a field. */
export function usePaste(onFiles: (files: File[]) => void, onText: (text: string) => void) {
  const handlers = useRef({ onFiles, onText });
  handlers.current = { onFiles, onText };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (document.querySelector('dialog[open]')) return;
      const text = e.clipboardData?.getData('text/plain').trim() ?? '';
      // Cells of a spreadsheet come with a picture of themselves. A copied file comes with its name.
      const found = Array.from(e.clipboardData?.files ?? []);
      const files = !text || found.some((f) => text.split('\n').some((line) => line.trim().endsWith(f.name))) ? found : [];
      if (!files.length && !text) return;
      e.preventDefault();
      if (files.length) handlers.current.onFiles(files);
      else handlers.current.onText(text);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
}

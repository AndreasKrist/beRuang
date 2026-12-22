import type { DesignImage } from './model/types';

/*
 * Pictures and textures that come with the editor. A design only remembers their name, so they are never
 * uploaded and take nothing from anyone's storage. Sources and licenses: design/THIRD_PARTY_ASSETS.md.
 */
const urls = import.meta.glob<string>('./assets/*.webp', { query: '?url', import: 'default', eager: true });

export const assetUrl = (name: string): string | undefined => urls[`./assets/${name}.webp`];

export async function builtinImage(image: Pick<DesignImage, 'asset'>): Promise<Blob | null> {
  const url = image.asset && assetUrl(image.asset);
  if (!url) return null;
  const res = await fetch(url);
  return res.ok ? await res.blob() : null;
}

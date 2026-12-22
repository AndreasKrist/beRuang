import type { DesignImage } from './types.ts';

/** `repeats` is for textures that can be laid edge to edge as a pattern. */
export interface BuiltinImage { asset: string; width: number; height: number; repeats?: boolean; kind: 'photo' | 'texture' }

export const BUILTIN_IMAGES: BuiltinImage[] = [
  { asset: 'photo-swan-lake', width: 2000, height: 1333, kind: 'photo' },
  { asset: 'texture-paper', width: 1024, height: 1024, kind: 'texture', repeats: true },
  { asset: 'texture-folded-paper', width: 1800, height: 1350, kind: 'texture' },
  { asset: 'texture-film-grain', width: 512, height: 512, kind: 'texture', repeats: true },
  { asset: 'texture-grunge', width: 1024, height: 1024, kind: 'texture', repeats: true },
  { asset: 'texture-fabric', width: 1024, height: 1024, kind: 'texture', repeats: true },
  { asset: 'texture-concrete', width: 1024, height: 1024, kind: 'texture', repeats: true },
];

/** The entry a design keeps for a built-in picture. The same one in every design. */
export function builtinEntry(asset: string): DesignImage {
  const found = BUILTIN_IMAGES.find((b) => b.asset === asset);
  if (!found) throw new Error(`no built-in picture called ${asset}`);
  return { id: `asset:${asset}`, asset, width: found.width, height: found.height, name: asset };
}

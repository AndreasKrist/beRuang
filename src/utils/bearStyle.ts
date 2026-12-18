import { useEffect, useState } from 'react';

export type BearFurId = 'honey' | 'cocoa' | 'polar' | 'matcha' | 'lavender' | 'charcoal';
export type BearAccessoryId = 'none' | 'beret' | 'glasses' | 'scarf' | 'sprout' | 'headphones';

export interface BearStyle {
  fur: BearFurId;
  accessory: BearAccessoryId;
}

export const BEAR_FURS: Record<BearFurId, { label: string; fur: string; inner: string; snout: string }> = {
  honey: { label: 'Honey', fur: '#E7C89F', inner: '#D3A673', snout: '#FAF7F0' },
  cocoa: { label: 'Cocoa', fur: '#A47148', inner: '#7B4F2C', snout: '#F2DFC6' },
  polar: { label: 'Polar', fur: '#F5F2EB', inner: '#DDD6C8', snout: '#FFFFFF' },
  matcha: { label: 'Matcha', fur: '#B5D6B2', inner: '#85B582', snout: '#F6FAF4' },
  lavender: { label: 'Lavender', fur: '#D5C6EC', inner: '#AC96D6', snout: '#FAF7FF' },
  charcoal: { label: 'Ink', fur: '#4D4D5C', inner: '#33333E', snout: '#E7E3DC' },
};

export const BEAR_ACCESSORIES: Array<{ id: BearAccessoryId; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'beret', label: 'Beret' },
  { id: 'glasses', label: 'Glasses' },
  { id: 'scarf', label: 'Scarf' },
  { id: 'sprout', label: 'Sprout' },
  { id: 'headphones', label: 'Headphones' },
];

const BEAR_STYLE_KEY = 'beruang:bear-style-v1';
const listeners = new Set<() => void>();

function readBearStyle(): BearStyle {
  try {
    const raw = localStorage.getItem(BEAR_STYLE_KEY);
    if (!raw) return { fur: 'honey', accessory: 'none' };
    const parsed = JSON.parse(raw) as Partial<BearStyle>;
    return {
      fur: parsed.fur && parsed.fur in BEAR_FURS ? parsed.fur : 'honey',
      accessory:
        parsed.accessory && BEAR_ACCESSORIES.some((a) => a.id === parsed.accessory)
          ? parsed.accessory
          : 'none',
    };
  } catch {
    return { fur: 'honey', accessory: 'none' };
  }
}

let currentStyle: BearStyle = readBearStyle();

export function setBearStyle(next: BearStyle): void {
  currentStyle = next;
  try {
    localStorage.setItem(BEAR_STYLE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  listeners.forEach((fn) => fn());
}

export function useBearStyle(): [BearStyle, (next: BearStyle) => void] {
  const [style, setStyleState] = useState<BearStyle>(currentStyle);
  useEffect(() => {
    const fn = () => setStyleState(currentStyle);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return [style, setBearStyle];
}

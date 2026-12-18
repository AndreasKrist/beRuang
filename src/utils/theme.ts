import { watchMedia } from './media';
import { useEffect, useLayoutEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_KEY = 'beruang:theme';
const listeners = new Set<() => void>();

export function getSavedTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore
  }
  return 'system';
}

function resolveEffectiveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

let currentTheme: ThemeMode = getSavedTheme();

// The illustrated public pages use light paper and fixed-color artwork.
// Apply their palette before paint without overwriting the workspace preference.
let publicPage = false;
export function usePaperTheme() {
  useLayoutEffect(() => {
    publicPage = true;
    applyTheme();
    return () => {
      publicPage = false;
      applyTheme();
    };
  }, []);
}

export function applyTheme(mode: ThemeMode = currentTheme): void {
  if (typeof document === 'undefined') return;
  const effective = publicPage ? 'light' : resolveEffectiveTheme(mode);
  document.documentElement.dataset.theme = effective;
  const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (scheme) scheme.content = effective === 'light' ? 'only light' : 'dark';
  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.content = effective === 'dark' ? '#151519' : '#FAF7F0';
  }
}

export function setThemeMode(mode: ThemeMode): void {
  currentTheme = mode;
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // ignore
  }
  applyTheme(mode);
  listeners.forEach((fn) => fn());
}

export function initTheme(): void {
  applyTheme(currentTheme);
  if (typeof window !== 'undefined' && window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    watchMedia(media, () => {
      if (currentTheme === 'system') applyTheme('system');
    });
  }
}

export function useTheme(): [ThemeMode, (mode: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(currentTheme);
  useEffect(() => {
    const fn = () => setMode(currentTheme);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return [mode, setThemeMode];
}

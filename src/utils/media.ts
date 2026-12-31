import { useSyncExternalStore } from 'react';

/** Older WebKit exposes MediaQueryList as a listener pair only. */
export function watchMedia(media: MediaQueryList, update: () => void) {
  if (media.addEventListener) {
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }
  media.addListener(update);
  return () => media.removeListener(update);
}

/** Follows a media query. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (update) => (typeof window.matchMedia === 'function' ? watchMedia(window.matchMedia(query), update) : () => {}),
    () => typeof window.matchMedia !== 'function' || window.matchMedia(query).matches,
    () => true,
  );
}

/** Wide enough for something that hangs at a button. Below this it is a sheet from the bottom. */
export const useWide = () => useMedia('(min-width: 768px)');

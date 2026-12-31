import { useEffect, useSyncExternalStore } from 'react';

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

/**
 * `--keyboard` is how much of the page the keyboard of a phone covers. Android makes the page smaller by itself; an
 * iPhone only lays the keyboard over it, and then what sits at the bottom has to move up.
 */
export function useKeyboardRoom() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const measure = () => {
      const covered = view.scale > 1.05 ? 0 : window.innerHeight - view.height - view.offsetTop;
      document.documentElement.style.setProperty('--keyboard', `${covered > 60 ? Math.round(covered) : 0}px`);
    };
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => { view.removeEventListener('resize', measure); view.removeEventListener('scroll', measure); };
  }, []);
}

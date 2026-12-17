import { flushSync } from 'react-dom';

/**
 * Cross-fades one screen into the next. Elements that share a
 * view-transition-name, like the logo, glide to their new place.
 */
export function smoothly(update: () => void) {
  const doc = document as Document & { startViewTransition?: (run: () => void) => unknown };
  if (!doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else doc.startViewTransition(() => flushSync(update));
}

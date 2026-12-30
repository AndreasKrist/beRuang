import { useEffect, useRef } from 'react';

export interface Spotlight { id: string; at: number; /** Shows its options too. */ open?: boolean }

/** Scrolls to an item someone opened from search and briefly outlines it. */
export function useSpotlight(target: Spotlight | null) {
  const shown = useRef(0);
  // Runs after every render because the item may appear a moment later.
  useEffect(() => {
    if (!target || shown.current === target.at || Date.now() - target.at > 3000) return;
    const el = document.getElementById('item-' + target.id);
    if (!el) return;
    shown.current = target.at;
    el.scrollIntoView({ block: 'center' });
    el.animate(
      [{ outline: '3px solid #2653F5', outlineOffset: '3px' },
       { outline: '3px solid transparent', outlineOffset: '3px' }],
      { duration: 2200, easing: 'ease-in' }
    );
  });
}

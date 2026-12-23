import { useLayoutEffect, useRef, type RefObject } from 'react';

/*
 * What every window of the editor does with the focus: it comes in, Tab goes round inside, Escape closes, and
 * afterwards you are back on the button or layer you came from.
 */

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
export const stopsIn = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(STOPS)].filter((s) => s.tabIndex >= 0 && s.getClientRects().length > 0 && getComputedStyle(s).visibility !== 'hidden');

/** Keeps Tab inside: from the last stop to the first one, and the other way round. */
export function goRound(e: KeyboardEvent, el: HTMLElement): void {
  const stops = stopsIn(el);
  const at = document.activeElement;
  if (!stops.length) { e.preventDefault(); return; }
  const [first, last] = [stops[0], stops[stops.length - 1]];
  const next = !el.contains(at) ? first : e.shiftKey && (at === first || at === el) ? last : !e.shiftKey && at === last ? first : null;
  if (!next) return;
  e.preventDefault();
  next.focus();
}

/** Back to where the focus was, unless something else took it on purpose. */
export function giveBack(el: HTMLElement | null, before: Element | null): void {
  const now = document.activeElement;
  if (now && now !== document.body && !el?.contains(now)) return;
  const to = before instanceof HTMLElement && before.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('.de-canvas');
  to?.focus({ preventScroll: true });
}

/** For a `<dialog>` as well as for a plain element with `role="dialog"`. The focus starts on `[data-first]`, or else on the window itself. */
export function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current!;
    const before = document.activeElement;
    if (el instanceof HTMLDialogElement) {
      if (!el.open) el.showModal();
      return () => giveBack(el, before);
    }
    (el.querySelector<HTMLElement>('[data-first]') ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // A menu or a color picker that was opened from here has the keys first.
      const at = document.activeElement;
      if (at && at !== document.body && !el.contains(at) && at.closest('[role=menu], [role=dialog], dialog')) return;
      if (e.key === 'Tab') goRound(e, el);
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); giveBack(el, before); };
  }, [ref]);
}

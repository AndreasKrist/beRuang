import React, { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

type Props = React.DialogHTMLAttributes<HTMLDialogElement> & { focusInput?: boolean };
let openCount = 0;
let initialOverflow = '';

// Portal out of clipped/translated panes. Keep native top-layer and focus
// behavior where available, and provide the same sheet on older WebViews.
export function StudioDialog({ open = true, focusInput, ...props }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const native = typeof HTMLDialogElement !== 'undefined' && !!HTMLDialogElement.prototype.showModal;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    if (openCount++ === 0) {
      initialOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    if (native) dialog.showModal();
    else dialog.querySelector<HTMLElement>('button, input, textarea')?.focus();
    return () => {
      if (native) dialog.close();
      if (--openCount === 0) document.body.style.overflow = initialOverflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, native]);
  useLayoutEffect(() => {
    if (focusInput) ref.current?.querySelector('input')?.focus();
  }, [focusInput, open]);

  if (!open) return null;
  const dialog = (
    <dialog {...props} ref={ref} open={native ? undefined : true} role="dialog" aria-modal="true"
      onCancel={event => {
        // React propagates cancel across portals. Dismiss just the top sheet.
        event.stopPropagation();
        event.preventDefault();
        props.onCancel?.(event);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        props.onKeyDown?.(event);
        if (native || event.defaultPrevented) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.dispatchEvent(new Event('cancel', { cancelable: true }));
        }
        if (event.key === 'Tab') {
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
            'a[href], button:enabled, input:enabled, textarea:enabled, [tabindex="0"]'
          )).filter(el => !el.hidden && el.getClientRects().length);
          const first = buttons[0], last = buttons[buttons.length - 1];
          if (!first || event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}
    />
  );
  return createPortal(native ? dialog : (
    <div className="dialog-fallback" onClick={(event) => {
      if (event.target === event.currentTarget) ref.current?.dispatchEvent(new Event('cancel', { cancelable: true }));
    }}>{dialog}</div>
  ), document.body);
}

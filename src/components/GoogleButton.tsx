import React, { useEffect, useRef, useState } from 'react';
import { useLanguage, useT } from '../i18n/translations';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: Record<string, string | number>
          ) => void;
        };
      };
    };
  }
}

const SCRIPT = 'https://accounts.google.com/gsi/client';
/** Google draws a 40px button. Ours matches the taller text fields. */
const SCALE = 1.2;

interface GoogleButtonProps {
  clientId: string;
  onCredential: (idToken: string) => void;
  /** Called when Google can't be reached, so the form can do without it. */
  onUnavailable: () => void;
}

/**
 * Google's own button inside our frame. While Google loads it first draws a
 * plain button, then a second one under it, then removes the first. Our
 * matching cover hides all of that and fades once the final one is there.
 */
export function GoogleButton({ clientId, onCredential, onUnavailable }: GoogleButtonProps) {
  const [lang] = useLanguage();
  const tr = useT();
  const slot = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onCredential, onUnavailable });
  handlers.current = { onCredential, onUnavailable };

  useEffect(() => {
    const el = slot.current!;
    el.textContent = '';
    let stopped = false;
    let settle = 0;
    let resize: ResizeObserver | undefined;

    const reveal = (after: number) => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => setReady(true), after);
    };
    const check = () => {
      const frame = el.querySelector('iframe');
      if (!frame) return;
      if (!frame.dataset.seen) {
        frame.dataset.seen = 'yes';
        frame.addEventListener('load', () => {
          frame.dataset.loaded = 'yes';
          check();
        });
      }
      if (!frame.dataset.loaded) return;
      const box = frame.getBoundingClientRect();
      if (box.height < 4) {
        // Google doesn't know this person, so its plain button stays.
        reveal(700);
      } else if (box.top - el.getBoundingClientRect().top < 10) {
        reveal(120);
      } else {
        // "Continue as …" still sits under the plain button it is replacing.
        setReady(false);
        reveal(3000);
      }
    };
    const drawn = new MutationObserver(check);

    // Embedded browsers sometimes block the script without firing an error.
    const deadline = window.setTimeout(() => {
      if (!stopped && !el.firstElementChild) handlers.current.onUnavailable();
    }, 8000);
    const start = () => {
      const id = window.google?.accounts?.id;
      if (stopped || !id) return;
      try {
        id.initialize({
          client_id: clientId,
          callback: (res) => { if (res.credential) handlers.current.onCredential(res.credential); },
        });
      } catch {
        handlers.current.onUnavailable();
        return;
      }
      let width = 0;
      const draw = () => {
        // A little wider than the frame, so Google's own square edge is cut off.
        const next = Math.min(400, Math.ceil((el.clientWidth + 6) / SCALE));
        if (el.clientWidth === 0 || next === width) return;
        width = next;
        setReady(false);
        el.textContent = '';
        try {
          id.renderButton(el, {
            theme: 'outline', size: 'large', shape: 'rectangular', text: 'continue_with', locale: lang, width,
          });
        } catch {
          handlers.current.onUnavailable();
          return;
        }
        reveal(3000);
      };
      drawn.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
      draw();
      resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(draw);
      resize?.observe(el);
    };

    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
    const failed = () => {
      script?.remove();
      if (!stopped) handlers.current.onUnavailable();
    };
    if (window.google?.accounts?.id) start();
    else {
      if (!script) {
        script = document.createElement('script');
        script.src = SCRIPT;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', start);
      script.addEventListener('error', failed);
    }
    return () => {
      stopped = true;
      window.clearTimeout(deadline);
      window.clearTimeout(settle);
      drawn.disconnect();
      resize?.disconnect();
      script?.removeEventListener('load', start);
      script?.removeEventListener('error', failed);
    };
  }, [clientId, lang]);

  return (
    <div className="google-button" data-ready={ready || undefined}>
      <div className="google-button__glass glass" />
      <div className="google-button__real">
        <div ref={slot} className="google-button__slot" style={{ '--scale': SCALE } as React.CSSProperties} />
      </div>
      <div className="google-button__cover" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 48 48">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
        <span>{tr('auth.google')}</span>
      </div>
    </div>
  );
}

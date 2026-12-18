import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Normal stacking order cannot put feedback above a modal's backdrop.
export function NoticeHost({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const sync = () => {
      const dialogs = document.querySelectorAll('dialog[open]');
      setHost(dialogs[dialogs.length - 1] ?? null);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
  return host ? createPortal(children, host) : children;
}

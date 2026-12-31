import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '../i18n/translations';
import { useWide } from '../utils/media';
import { StudioDialog } from './StudioDialog';

/*
 * Pickers and menus. On a laptop they hang at the button that opened them, so the page stays in sight; on a phone they
 * are a sheet from the bottom. Escape and a click outside always close them.
 */

type Anchor = React.RefObject<HTMLElement | null>;

const FOCUSABLE = 'a[href], button:enabled, input:enabled, textarea:enabled, select:enabled, [tabindex="0"]';
const focusables = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
const topDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1);

/** The open ones, the last on top. A picker inside a panel closes before the panel. */
const open: HTMLElement[] = [];
export const popoverOpen = () => open.length > 0;
/** True when it lies in the page itself and not in something that floats above it. */
export const inPage = (target: EventTarget | null) => target instanceof Element && !target.closest('.popover, dialog, .studio-toast');

interface FloatingProps extends React.HTMLAttributes<HTMLDivElement> {
  anchor: Anchor;
  /** `back` when the focus should return to the button. */
  onClose: (back: boolean) => void;
}

/** The part both kinds share: on top of everything, at its button, and closed by a click elsewhere. */
function Floating({ anchor, onClose, className, children, onKeyDown, ...props }: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<React.CSSProperties>({ left: 0, top: 0 });
  const close = useRef(onClose);
  close.current = onClose;
  // A window that is open keeps everything outside it asleep, so the popover has to be in there with its button. Else it
  // goes in the same part of the page, where a screen reader looks for it.
  const [host] = useState(() => { const from = anchor.current; return from?.closest('dialog') ?? from?.closest('main') ?? from?.closest('.studio-topbar') ?? document.body; });

  useLayoutEffect(() => {
    const box = ref.current!;
    // An old browser without this shows it with its z-index.
    box.showPopover?.();
    open.push(box);
    const place = () => {
      if (!anchor.current) return;
      const from = anchor.current.getBoundingClientRect();
      const [width, height] = [box.offsetWidth, box.scrollHeight + box.offsetHeight - box.clientHeight];
      const [page, view] = [document.documentElement.clientWidth, window.innerHeight];
      const [below, above] = [view - from.bottom - 14, from.top - 14];
      const up = height > below && above > below;
      const room = Math.max(160, up ? above : below);
      setAt({
        left: Math.max(8, Math.min(from.left, page - width - 8)),
        top: up ? Math.max(8, from.top - 6 - Math.min(height, room)) : Math.min(from.bottom + 6, view - 8 - Math.min(height, room)),
        maxHeight: room,
      });
    };
    // Before anything is painted, so it is never seen anywhere else.
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    watch?.observe(box);
    if (anchor.current) watch?.observe(anchor.current);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      open.splice(open.indexOf(box), 1);
      watch?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor]);

  useEffect(() => {
    const above = () => { const dialog = topDialog(); return Boolean(dialog && !dialog.contains(ref.current)); };
    const away = (e: Event) => {
      if (!(e.target instanceof Node) || above()) return;
      const mine = open.indexOf(ref.current!);
      if (anchor.current?.contains(e.target) || open.slice(mine).some((box) => box.contains(e.target as Node))) return;
      if (e.target instanceof Element && e.target.closest('.studio-toast')) return;
      close.current(false);
    };
    // Wherever the focus is.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || above() || open.at(-1) !== ref.current) return;
      e.preventDefault();
      e.stopPropagation();
      close.current(true);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [anchor]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    // What happens in here is not for the form or the list it was opened from.
    <div {...props} ref={ref} className={`popover ${className ?? ''}`} popover="manual" style={at}
      onClick={stop} onSubmit={stop} onPointerDown={stop} onDoubleClick={stop} onFocus={stop} onBlur={stop}
      onKeyDown={(e) => { e.stopPropagation(); onKeyDown?.(e); }}>
      {children}
    </div>,
    host,
  );
}

interface PopoverProps {
  anchor: Anchor;
  label: string;
  onClose: () => void;
  className?: string;
  /** Shows the title on a laptop too. The sheet always has one. */
  titled?: boolean;
  /** What gets the focus: this, or else the first thing in it. */
  focus?: string;
  children: React.ReactNode;
}

/** Something to choose or fill in. */
export function Popover({ anchor, label, onClose, className = '', titled, focus, children }: PopoverProps) {
  const tr = useT();
  const wide = useWide();
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = body.current;
    const first = box && ((focus && box.querySelector<HTMLElement>(focus)) || focusables(box)[0]);
    first?.focus({ preventScroll: true });
    if (first && !wide) first.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!wide) {
    return (
      <StudioDialog className={`note-sheet is-sheet ${className}`} aria-label={label} onCancel={onClose}
        onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
        onSubmit={(e) => e.stopPropagation()}>
        <div className="note-sheet-content">
          <header>
            <h3>{label}</h3>
            <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}><X size={20} /></button>
          </header>
          <div ref={body} className="popover__body">{children}</div>
        </div>
      </StudioDialog>
    );
  }
  return (
    <Floating anchor={anchor} role="dialog" aria-label={label} className={className}
      onClose={(back) => { onClose(); if (back) anchor.current?.focus({ preventScroll: true }); }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const all = focusables(e.currentTarget);
        if (document.activeElement !== (e.shiftKey ? all[0] : all.at(-1))) return;
        e.preventDefault();
        (e.shiftKey ? all.at(-1) : all[0])?.focus();
      }}>
      {titled && <h3 className="popover__title">{label}</h3>}
      <div ref={body} className="popover__body">{children}</div>
    </Floating>
  );
}

export interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  danger?: boolean;
  /** A line above it, with these words when there are any. */
  after?: true | string;
  onSelect: () => void;
}

/** A list of things to do. */
export function Menu({ anchor, label, items, onClose }: { anchor: Anchor; label: string; items: MenuItem[]; onClose: () => void }) {
  const tr = useT();
  const wide = useWide();
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (wide) list.current?.querySelector('button')?.focus({ preventScroll: true }); }, [wide]);
  const back = () => { onClose(); anchor.current?.focus({ preventScroll: true }); };
  const buttons = (
    <div ref={list} className="menu-list" {...(wide ? {} : { role: 'menu', 'aria-label': label })}
      onKeyDown={(e) => {
        const all = [...list.current!.querySelectorAll('button')];
        const now = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        all.at(to % all.length)?.focus();
      }}>
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.after && <hr role="separator" />}
          {typeof item.after === 'string' && <span className="menu-list__group" role="presentation">{item.after}</span>}
          <button type="button" role="menuitem" tabIndex={wide ? -1 : undefined} className={item.danger ? 'is-danger' : undefined} onClick={() => { back(); item.onSelect(); }}>
            {item.icon}<span>{item.label}{item.hint && <small>{item.hint}</small>}</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
  if (!wide) {
    return (
      <StudioDialog className="note-sheet is-sheet" aria-label={label} onCancel={onClose}
        onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
        <div className="note-sheet-content">
          <header>
            <h3>{label}</h3>
            <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}><X size={20} /></button>
          </header>
          {buttons}
        </div>
      </StudioDialog>
    );
  }
  return (
    <Floating anchor={anchor} role="menu" aria-label={label} className="popover--menu" onClose={(b) => (b ? back() : onClose())}
      // On to what comes after the button, as if the menu hadn't been there.
      onKeyDown={(e) => { if (e.key === 'Tab') back(); }}>
      {buttons}
    </Floating>
  );
}

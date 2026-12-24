import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { round } from '../model/geometry';
import { giveBack, goRound } from './modal';
import { holdBack } from './pending';

/** After choosing something to place, the next key should work on the design, not press the button again. */
export const focusCanvas = (): void => document.querySelector<HTMLElement>('.de-canvas')?.focus({ preventScroll: true });

export const MIXED = Symbol('mixed');
export type Maybe<T> = T | typeof MIXED;

/** The value all items share, or MIXED. */
export function shared<A, T>(items: A[], read: (item: A) => T): Maybe<T> {
  const first = read(items[0]);
  return items.every((i) => Object.is(read(i), first)) ? first : MIXED;
}

const tidyNumber = (text: string): string => text.trim().replace(/,/g, '.').replace(/[×x](?=\s*-?[\d.])/gi, '*').replace(/÷/g, '/').replace(/^([-+*/])=/, '$1').replace(/(px|%|°)$/i, '').trim();

/** "+10", "*2", "/2" or "-=5" as something to do with every value, or null when it is a value of its own. */
export function readStep(text: string): ((v: number) => number) | null {
  const m = /^([-+*/])\s*(-?\d*\.?\d+)$/.exec(tidyNumber(text));
  if (!m || (m[1] === '-' && !/^\s*-=/.test(text)) || (m[1] === '/' && !Number(m[2]))) return null;
  const by = Number(m[2]);
  return (v) => (m[1] === '+' ? v + by : m[1] === '-' ? v - by : m[1] === '*' ? v * by : v / by);
}

/** Reads "120", "100+20", "50*2" or, with a current value, "+10" and "*2". */
export function readNumber(text: string, current: number | null): number | null {
  const each = current === null ? null : readStep(text);
  if (each) return each(current!);
  const s = tidyNumber(text);
  const n = '(-?\\d*\\.?\\d+)';
  const plain = new RegExp(`^${n}$`).exec(s);
  if (plain) return Number(plain[1]);
  const full = new RegExp(`^${n}\\s*([-+*/])\\s*${n}$`).exec(s);
  const short = /^([+*/])\s*(-?\d*\.?\d+)$/.exec(s);
  const [a, op, b] = full ? [Number(full[1]), full[2], Number(full[3])] : short && current !== null ? [current, short[1], Number(short[2])] : [0, '', 0];
  const out = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' && b ? a / b : NaN;
  return Number.isFinite(out) ? out : null;
}

interface NumberProps {
  label: string;
  icon: React.ReactNode;
  value: Maybe<number>;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  places?: number;
  unit?: string;
  mixedLabel: string;
  disabled?: boolean;
  /** Changes every selected value on its own, for "+10" while they differ. */
  onEach?: (step: (v: number) => number) => void;
}

/** A number that is typed and left standing counts after this long, also when nobody leaves the field. */
const SETTLE_MS = 800;

/** Type a number or sum, use the arrow keys, or drag the icon. */
export function NumberField({ label, icon, value, onChange, onEach, min = -1e6, max = 1e6, step = 1, places = 2, unit = '', mixedLabel, disabled }: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const shown = value === MIXED ? '' : `${round(value, places)}${unit}`;
  const fit = (n: number) => round(Math.min(max, Math.max(min, n)), places);
  const waiting = useRef(0);
  const take = (text: string) => {
    window.clearTimeout(waiting.current);
    const step = value === MIXED && onEach ? readStep(text) : null;
    if (step) { onEach!((v) => fit(step(v))); return; }
    const next = readNumber(text, value === MIXED ? null : value);
    if (next !== null && (value === MIXED || fit(next) !== round(value, places))) onChange(fit(next));
  };
  /** What is typed right now. Enter also leaves the field, before anything is drawn again: "+10" must only count once. */
  const typed = useRef<string | null>(null);
  typed.current = draft;
  const commit = () => {
    const text = typed.current;
    if (text === null) return;
    typed.current = null;
    setDraft(null);
    if (text !== shown) take(text);
  };
  const settle = useRef(take);
  settle.current = take;
  useEffect(() => () => window.clearTimeout(waiting.current), []);
  const finish = useRef(commit);
  finish.current = commit;
  // Another layer being picked counts as leaving the field.
  useEffect(() => (draft === null ? undefined : holdBack(() => finish.current())), [draft === null]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="de-field" title={label} data-disabled={disabled || undefined}>
      <span
        className="de-field__icon"
        aria-hidden="true"
        onPointerDown={(e) => {
          if (value === MIXED || disabled) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, from: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const moved = Math.round((e.clientX - drag.current.x) / 2) * step * (e.shiftKey ? 10 : 1);
          onChange(fit(drag.current.from + moved));
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
      >
        {icon}
      </span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        autoComplete="off"
        disabled={disabled}
        placeholder={value === MIXED ? mixedLabel : undefined}
        title={value === MIXED && onEach ? `${label}: +10, *2` : undefined}
        value={draft ?? shown}
        onFocus={(e) => { const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          window.clearTimeout(waiting.current);
          // A sum may still be going on; only a whole number is taken over by itself.
          if (/^\s*-?\d+([.,]\d+)?\s*(px|%|°)?\s*$/i.test(text)) waiting.current = window.setTimeout(() => settle.current(text), SETTLE_MS);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); e.currentTarget.blur(); }
          if (e.key === 'Escape') { window.clearTimeout(waiting.current); setDraft(null); const el = e.currentTarget; requestAnimationFrame(() => el.blur()); }
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && value === MIXED && onEach) {
            e.preventDefault();
            const by = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            onEach((v) => fit(v + by));
          }
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && value !== MIXED) {
            e.preventDefault();
            const from = readNumber(draft ?? shown, value) ?? value;
            window.clearTimeout(waiting.current);
            const next = fit(from + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            setDraft(null);
            onChange(next);
          }
        }}
      />
    </label>
  );
}

interface SelectProps<T extends string> {
  label: string;
  value: Maybe<T>;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  mixedLabel?: string; disabled?: boolean;
}

export function SelectField<T extends string>({ label, value, options, onChange, mixedLabel = '', disabled }: SelectProps<T>) {
  return (
    <span className="de-select" title={label}>
      <select aria-label={label} disabled={disabled} value={value === MIXED ? '' : value} onChange={(e) => onChange(e.target.value as T)}>
        {value === MIXED && <option value="" disabled>{mixedLabel}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </span>
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { label: string; on?: boolean; hint?: string }

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, on, hint, className = '', ...rest }, ref) {
  return (
    <button
      ref={ref} type="button" className={`de-icon ${className}`} aria-label={label} title={hint ? `${label} (${hint})` : label}
      aria-pressed={on} {...rest}
    />
  );
});

export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children?: React.ReactNode }) {
  const id = useId();
  return (
    <section className="de-section" aria-labelledby={id}>
      <header><h3 id={id}>{title}</h3>{action}</header>
      {children}
    </section>
  );
}

/** Arrow keys, Home and End move between the buttons of a row of tabs or tools, as screen readers announce it. */
export function moveInRow(e: React.KeyboardEvent<HTMLElement>, press = false): void {
  const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -Infinity, End: Infinity } as Record<string, number>)[e.key];
  if (!step) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((b) => b.offsetParent);
  const i = all.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  e.stopPropagation();
  const next = all[step === -Infinity ? 0 : step === Infinity ? all.length - 1 : (i + step + all.length) % all.length];
  next.focus();
  if (press) next.click();
}

/** Text that turns into a field on double-click, with Enter, or when `editing` is set. `plain` where something around it takes the keys, like a tree. */
export function EditableName({ value, label, editing, onEditing, onSave, plain, click }: {
  /** One click is enough, for a name that a click does nothing else with. */
  click?: boolean;
  plain?: boolean; value: string; label: string; editing: boolean; onEditing: (on: boolean) => void; onSave: (name: string) => void;
}) {
  const done = useRef(false);
  const byKey = useRef(false);
  const name = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    done.current = false;
    // After Enter or Escape the keys go on where they were: in the tree, or on the name.
    if (!editing && byKey.current) (name.current?.closest<HTMLElement>('[role=tree]') ?? name.current)?.focus({ preventScroll: true });
    byKey.current = false;
  }, [editing]);
  if (!editing) {
    return (
      <span
        ref={name} className="de-name" onDoubleClick={(e) => { e.stopPropagation(); onEditing(true); }} onClick={click ? () => onEditing(true) : undefined}
        {...(plain ? {} : { role: 'button', tabIndex: 0, 'aria-label': `${value}, ${label}`, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); e.stopPropagation(); onEditing(true); } } })}
      >{value}</span>
    );
  }
  const finish = (text: string | null) => {
    if (done.current) return;
    done.current = true;
    const next = text?.trim().slice(0, 120);
    if (next && next !== value) onSave(next);
    onEditing(false);
  };
  return (
    <input
      className="de-name-input" aria-label={label} defaultValue={value} autoFocus maxLength={120}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' || e.key === 'Escape') { byKey.current = true; finish(e.key === 'Enter' ? e.currentTarget.value : null); }
      }}
    />
  );
}

/** A small panel next to a control. Closes on Escape or a click outside it. */
export function Popover({ anchor, label, onClose, children }: {
  anchor: HTMLElement | null; label: string; onClose: () => void; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const a = anchor?.getBoundingClientRect();
      const panel = anchor?.closest('.de-side')?.getBoundingClientRect();
      const { width, height } = el.getBoundingClientRect();
      const left = (panel?.left ?? a?.left ?? 0) - width - 8;
      setAt({
        left: left < 8 ? Math.max(8, Math.min(window.innerWidth - width - 8, a?.left ?? 8)) : left,
        top: Math.max(8, Math.min(window.innerHeight - height - 8, (a?.top ?? 0) - 12)),
      });
    };
    place();
    const size = new ResizeObserver(place);
    size.observe(el);
    window.addEventListener('resize', place);
    return () => { size.disconnect(); window.removeEventListener('resize', place); };
  }, [anchor]);

  useEffect(() => {
    const el = ref.current;
    if (!el?.contains(document.activeElement)) el?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) close.current();
    };
    // Caught before anything else: focus may have been on a button that just disappeared.
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && ref.current?.contains(document.activeElement)) goRound(e, ref.current);
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
      anchor?.focus();
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
      if (el?.contains(document.activeElement)) giveBack(el, anchor);
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={ref} className="de-popover" role="dialog" aria-label={label} tabIndex={-1}
      style={{ left: at?.left ?? 0, top: at?.top ?? 0, opacity: at ? undefined : 0 }} // Not `visibility`: what is hidden can’t take the focus.
    >
      {children}
    </div>,
    document.body,
  );
}

export type MenuItem = { label: string; keys?: string; disabled?: boolean; danger?: boolean; run: () => void } | 'line';

export function Menu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const back = useRef<Element | null>(document.activeElement);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - height - 8)) });
    ref.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('wheel', away, true);
      window.removeEventListener('blur', away);
    };
  }, []);

  const leave = () => {
    onClose();
    if (back.current instanceof HTMLElement) back.current.focus({ preventScroll: true });
  };
  return createPortal(
    <div
      ref={ref} className="de-menu" role="menu" aria-label={label} style={at}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); leave(); }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        const i = all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
        all[(i + all.length) % all.length]?.focus();
      }}
    >
      {items.map((item, i) => (item === 'line' ? <hr key={i} /> : (
        <button
          key={item.label} type="button" role="menuitem" disabled={item.disabled} className={item.danger ? 'is-danger' : undefined}
          onClick={() => { leave(); item.run(); }}
        >
          <span>{item.label}</span>{item.keys && <kbd>{item.keys}</kbd>}
        </button>
      )))}
    </div>,
    document.body,
  );
}

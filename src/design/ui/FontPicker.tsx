import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { FONTS, findFont, loadGoogleFontsCatalog, type FontFamily } from '../engine/fonts';
import { searchFontCatalog } from '../model/fontCatalog';
import { useSay } from '../strings';
import { MIXED, Popover, type Maybe } from './controls';

interface FontPickerProps {
  label: string;
  value: Maybe<string>;
  mixedLabel?: string;
  onChange: (family: string) => void;
}

const KIND_LABEL: Record<FontFamily['kind'], string> = {
  sans: 'Sans',
  serif: 'Serif',
  mono: 'Mono',
  hand: 'Hand',
  display: 'Display',
};

/**
 * Searchable Google Fonts picker.
 * Shows the 15 bundled default fonts when empty; searches the cached full Google Fonts catalog
 * when typing. Font binaries are NEVER fetched while browsing — only when a font is chosen.
 */
export function FontPicker({ label, value, mixedLabel = '', onChange }: FontPickerProps) {
  const say = useSay();
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<FontFamily[]>(FONTS);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void loadGoogleFontsCatalog().then((all) => {
      if (!cancelled) {
        setCatalog(all);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim();
    if (!q) {
      const current = value !== MIXED && value && !FONTS.some((f) => f.name === value)
        ? (findFont(value) ?? { name: value, slug: value.toLowerCase().replace(/\s+/g, '-'), min: 100, max: 900, kind: 'sans' as const })
        : null;
      return current ? [current, ...FONTS] : FONTS;
    }
    return searchFontCatalog(FONTS, catalog, q, 60);
  }, [query, catalog, value]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setQuery('');
  };

  const shown = value === MIXED ? mixedLabel : value;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="de-font-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={value === MIXED ? 'is-mixed' : undefined}>{shown}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <Popover anchor={btnRef.current} label={label} onClose={() => { setOpen(false); setQuery(''); }}>
          <div className="de-font-picker">
            <div className="de-font-picker__search">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                autoFocus
                aria-label={say('searchFonts')}
                placeholder={say('searchFonts')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActive((i) => Math.min(items.length - 1, i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActive((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && items[active]) {
                    e.preventDefault();
                    pick(items[active].name);
                  }
                }}
              />
            </div>
            <div className="de-font-picker__head">
              <span>{query.trim() ? say('googleFonts') : say('defaultFonts')}</span>
              <span>
                {loading
                  ? say('loadingFonts')
                  : catalog.length > FONTS.length
                    ? say('googleFontsCount', { count: catalog.length })
                    : ''}
              </span>
            </div>
            <div ref={listRef} className="de-font-picker__list" role="listbox" aria-label={label}>
              {items.length ? items.map((f, idx) => {
                const selected = value !== MIXED && f.name === value;
                return (
                  <button
                    key={f.name}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`de-font-item${idx === active ? ' is-active' : ''}${selected ? ' is-selected' : ''}`}
                    onMouseEnter={() => setActive(idx)}
                    onClick={() => pick(f.name)}
                  >
                    <span className="de-font-item__check" aria-hidden="true">
                      {selected ? <Check size={12} /> : null}
                    </span>
                    <span className="de-font-item__name">{f.name}</span>
                    <span className="de-font-item__kind">{KIND_LABEL[f.kind]}</span>
                  </button>
                );
              }) : (
                <p className="de-font-picker__empty">
                  {loading ? say('loadingFonts') : say('noFontsFound')}
                </p>
              )}
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

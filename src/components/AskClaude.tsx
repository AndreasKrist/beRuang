import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Settings, Sparkles, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast } from '../types/workspace';
import type { ClaudeAbility } from '../utils/claudeMay';
import { fitsInAddress, openClaude, savedClaudePlace } from '../utils/openClaude';
import { useResilientQuery } from '../utils/useResilientConvex';
import { StudioDialog } from './StudioDialog';

/* The buttons that open Claude with a prompt. The prompts themselves: `utils/claudePrompt.ts`. */

export interface ClaudeStatus {
  available: boolean;
  url: string;
  connections: { id: string; name: string; host: string; scopes: string[]; createdAt: number; lastUsedAt: number | null }[];
  may: Record<ClaudeAbility, boolean> | null;
}
const qStatus = makeFunctionReference<'query'>('mcpAuth:status');
export const useClaudeStatus = (sessionToken: string) => useResilientQuery<ClaudeStatus | null>(qStatus, 'mcpAuth:status', { sessionToken });

/** Copies a prompt and opens Claude with it. */
export function useAskClaude(onToast: ShowToast): (prompt: string) => Promise<void> {
  const tr = useT();
  return async (prompt) => {
    const copied = await navigator.clipboard.writeText(prompt).then(() => true, () => false);
    const place = savedClaudePlace();
    if (!openClaude(place, prompt)) onToast(tr('claude.popupBlocked'), () => { openClaude(place, prompt); }, tr('claude.openClaude'));
    else onToast(tr(!copied ? 'claude.promptNotCopied' : fitsInAddress(prompt) ? 'claude.promptCopied' : 'claude.promptLong'));
  };
}

export interface ClaudeChoice { label: TranslationKey; prompt: (lang: 'en' | 'id') => string }
interface Props {
  /** One of them is a button by itself, more are a menu. */
  choices: ClaudeChoice[];
  /** Only the sign, for a row of icons. */
  icon?: boolean;
  className?: string;
  onToast: ShowToast;
  onOpenSettings: () => void;
}

/** Shown once an account may connect Claude. What a friend shared can't be reached by Claude, so leave it out there. */
export function AskClaude(props: Props) {
  const { syncMode, auth } = useWorkspace();
  return syncMode === 'convex' && auth.sessionToken ? <Ask {...props} sessionToken={auth.sessionToken} /> : null;
}

function Ask({ sessionToken, choices, icon, className = 'btn btn--secondary btn--sm', onToast, onOpenSettings }: Props & { sessionToken: string }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { data } = useClaudeStatus(sessionToken);
  const ask = useAskClaude(onToast);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState(false);
  if (!data?.available) return null;

  const connected = data.connections.length > 0;
  const menu = choices.length > 1;
  const label = tr(menu ? 'claude.start' : choices[0].label);
  const run = (choice: ClaudeChoice) => void ask(choice.prompt(lang));
  const press = () => { if (!connected) setFirst(true); else if (menu) setOpen(!open); else run(choices[0]); };
  return (
    <>
      <button ref={button} type="button" className={className} aria-haspopup={menu && connected ? 'menu' : undefined} aria-expanded={menu && connected ? open : undefined}
        aria-label={icon ? label : undefined} title={icon ? label : undefined} onClick={press}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && menu && connected) { e.preventDefault(); setOpen(true); }
          if (open && (e.key === 'Escape' || e.key === 'Tab')) { e.stopPropagation(); setOpen(false); }
        }}>
        <Sparkles size={icon ? 19 : 15} aria-hidden="true" />{!icon && <span>{label}</span>}{!icon && menu && <ChevronDown size={14} aria-hidden="true" />}
      </button>
      {open && <Menu label={label} choices={choices} button={button} onClose={() => setOpen(false)} onChoose={run} />}
      {first && <ConnectFirst onClose={() => setFirst(false)} onOpenSettings={onOpenSettings} />}
    </>
  );
}

function Menu({ label, choices, button, onClose, onChoose }: { label: string; choices: ClaudeChoice[]; button: React.RefObject<HTMLButtonElement | null>; onClose: () => void; onChoose: (choice: ClaudeChoice) => void }) {
  const tr = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0 });
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const menu = ref.current!;
    // On top of everything without leaving its place in the page. An old browser shows it in place.
    menu.showPopover?.();
    const place = () => {
      if (!button.current) return;
      const [from, size] = [button.current.getBoundingClientRect(), menu.getBoundingClientRect()];
      const below = from.bottom + 6;
      setAt({ left: Math.max(8, Math.min(from.left, document.documentElement.clientWidth - size.width - 8)), top: below + size.height > window.innerHeight - 8 ? Math.max(8, from.top - 6 - size.height) : below });
    };
    // Before anything is painted, so it is never seen anywhere else.
    place();
    menu.querySelector('button')?.focus({ preventScroll: true });
    // It stays at its button, also while the page is still on its way to a task.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [button]);
  useEffect(() => {
    const away = (e: Event) => { if (!(e.target instanceof Node) || !(ref.current?.contains(e.target) || button.current?.contains(e.target))) close.current(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [button]);
  const leave = () => { onClose(); button.current?.focus({ preventScroll: true }); };
  return (
    <div ref={ref} className="ask-menu" popover="manual" role="menu" aria-label={label} style={at}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
        // On to what comes after the button, as if the menu hadn't been there.
        if (e.key === 'Tab') { leave(); return; }
        const all = [...ref.current!.querySelectorAll('button')];
        const now = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        all.at(to % all.length)?.focus();
      }}>
      {choices.map((choice) => (
        <button key={choice.label} type="button" role="menuitem" tabIndex={-1} onClick={() => { leave(); onChoose(choice); }}>{tr(choice.label)}</button>
      ))}
    </div>
  );
}

function ConnectFirst({ onClose, onOpenSettings }: { onClose: () => void; onOpenSettings: () => void }) {
  const tr = useT();
  const id = useId();
  return (
    <StudioDialog className="note-sheet" aria-labelledby={id} onCancel={onClose}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="note-sheet-content">
        <header>
          <h3 id={id}>{tr('claude.firstTitle')}</h3>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}><X size={20} /></button>
        </header>
        <p>{tr('claude.firstBody')}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn--secondary" onClick={onClose}>{tr('common.cancel')}</button>
          <button type="button" className="btn btn--primary" onClick={() => { onClose(); onOpenSettings(); }}>
            <Settings size={16} aria-hidden="true" /><span>{tr('claude.toSettings')}</span>
          </button>
        </div>
      </div>
    </StudioDialog>
  );
}

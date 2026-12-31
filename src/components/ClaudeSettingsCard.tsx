import React, { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, KeyRound, Sparkles, Unplug, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import type { ShowToast } from '../types/workspace';
import { copyText } from '../utils/clipboard';
import { friendlyError } from '../utils/friendlyError';
import { ABILITIES, type ClaudeAbility } from '../utils/claudeMay';
import { addToClaudeUrl, CONNECTORS_URL, useClaudePlace, type ClaudePlace } from '../utils/openClaude';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { ClaudeActivity, type OpenItem } from './ClaudeChanges';
import { ContextBox, Suggestions } from './ClaudeContext';
import { useClaudeStatus, type ClaudeStatus } from './AskClaude';
import { shortTime } from './ClaudeParts';
import { StudioDialog } from './StudioDialog';

const mDisconnect = makeFunctionReference<'mutation'>('mcpAuth:disconnect');
const WRITE = 'beruang.write';
const mSetMay = makeFunctionReference<'mutation'>('mcpAuth:setMay');

/** What Claude may do, each with a switch. The server checks it with every change. */
function May({ sessionToken, may, writes, onToast }: { sessionToken: string; may: Record<ClaudeAbility, boolean>; writes: boolean; onToast: ShowToast }) {
  const tr = useT();
  const setMay = useResilientMutation(mSetMay, 'mcpAuth:setMay');
  /** Shown at once, until the server has answered. */
  const [wish, setWish] = useState<Partial<Record<ClaudeAbility, boolean>>>({});
  const change = async (ability: ClaudeAbility, on: boolean) => {
    setWish((w) => ({ ...w, [ability]: on }));
    try {
      await setMay({ sessionToken, ability, on });
    } catch (err) {
      setWish((w) => ({ ...w, [ability]: !on }));
      onToast(friendlyError(err));
    }
  };
  return (
    <>
      <h3 className="settings-subheading">{tr('claude.mayTitle')}</h3>
      <p className="muted-hint">{tr('claude.mayHint')}</p>
      {!writes && <p className="muted-hint"><strong>{tr('claude.mayOff')}</strong></p>}
      <ul className="claude-may">
        {ABILITIES.map((ability) => {
          const on = wish[ability] ?? may[ability];
          const hint = ability === 'changeTasks' ? tr('claude.may.changeTasksHint') : ability === 'suggestContext' ? tr('claude.may.suggestContextHint') : ability === 'planDay' ? tr('claude.may.planDayHint') : '';
          return (
            <li key={ability} className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <strong id={`may-${ability}`}>{tr(`claude.may.${ability}`)}</strong>
                {hint && <span id={`may-${ability}-hint`}>{hint}</span>}
              </div>
              <button type="button" role="switch" aria-checked={on} aria-labelledby={`may-${ability}`} aria-describedby={hint ? `may-${ability}-hint` : undefined}
                className={`ai-switch-btn ${on ? 'is-on' : ''}`} onClick={() => void change(ability, !on)}>
                <span>{tr(on ? 'switch.on' : 'switch.off')}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

type Connection = ClaudeStatus['connections'][number];

/** Claude only asks for permission when it connects. So a connection with less than there is now has to be made once more. */
function Renew({ connection, busy, onEnd, onClose }: { connection: Connection; busy: boolean; onEnd: () => Promise<boolean>; onClose: () => void }) {
  const tr = useT();
  const own = connection.host !== 'claude.ai' && connection.host !== 'claude.com';
  const go = async () => { if (await onEnd()) onClose(); };
  return (
    <StudioDialog className="note-sheet" aria-labelledby="claude-renew" onCancel={onClose} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="note-sheet-content">
        <header>
          <h3 id="claude-renew">{tr('claude.renewTitle')}</h3>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}><X size={20} /></button>
        </header>
        <p>{tr('claude.renewBody')}</p>
        {own ? <p>{tr('claude.renewOwn')}</p> : (
          <ol className="claude-steps">{(['claude.renewStep1', 'claude.renewStep2', 'claude.renewStep3'] as const).map((key) => <li key={key}>{tr(key)}</li>)}</ol>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn--secondary" onClick={onClose}>{tr('common.cancel')}</button>
          {own
            ? <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void go()}>{tr('claude.renewEnd')}</button>
            // A link, so that no browser stops the new tab.
            : <a className="btn btn--primary" href={CONNECTORS_URL} target="_blank" rel="noopener noreferrer" onClick={() => void go()}><ExternalLink size={16} aria-hidden="true" /><span>{tr('claude.renewGo')}</span></a>}
        </div>
      </div>
    </StudioDialog>
  );
}

/** The same connector in Claude Code: one line for the terminal, and what to say then. */
function InClaudeCode({ url, onToast }: { url: string; onToast: ShowToast }) {
  const tr = useT();
  const command = `claude mcp add --transport http beruang ${url}`;
  const copy = (text: string) => void copyText(text, tr('claude.copied'), onToast);
  return (
    <details className="claude-how claude-code">
      <summary>{tr('claude.code')}</summary>
      <ol>
        <li>
          <label htmlFor="claude-code">{tr('claude.code1')}</label>
          <div className="claude-url">
            <input id="claude-code" className="field-input" readOnly value={command} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn--secondary" aria-label={`${tr('common.copy')}: ${command}`} onClick={() => copy(command)}><Copy size={15} aria-hidden="true" /><span>{tr('common.copy')}</span></button>
          </div>
        </li>
        <li>{tr('claude.code2')}</li>
        <li>
          {tr('claude.code3')}
          <ul className="claude-examples">
            {(['claude.codeExample1', 'claude.codeExample2'] as const).map((key) => (
              <li key={key}><q>{tr(key)}</q><button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('common.copy')}: ${tr(key)}`} onClick={() => copy(tr(key))}><Copy size={14} aria-hidden="true" /><span>{tr('common.copy')}</span></button></li>
            ))}
          </ul>
        </li>
      </ol>
      <p className="muted-hint">{tr('claude.codeHint')}</p>
    </details>
  );
}

export function ClaudeSettingsCard({ sessionToken, focus, onFocused, onOpenItem, onToast }: { sessionToken: string; focus?: boolean; onFocused?: () => void; onOpenItem: OpenItem; onToast: ShowToast }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { data, refetch } = useClaudeStatus(sessionToken);
  const disconnect = useResilientMutation(mDisconnect, 'mcpAuth:disconnect');
  const [place, setPlace] = useClaudePlace();
  const [showActivity, setShowActivity] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renewing, setRenewing] = useState<Connection | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const ready = Boolean(data?.available);
  useEffect(() => {
    if (!focus || !ready) return;
    title.current?.scrollIntoView({ block: 'start' });
    title.current?.focus({ preventScroll: true });
    onFocused?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ready]);
  if (!data) return null;
  if (!data.available) return <div className="settings-card settings-card--quiet"><p className="muted-hint"><Sparkles size={15} aria-hidden="true" /> {tr('settings.claudeUnavailable')}</p></div>;

  const connected = data.connections.length > 0;
  const writes = data.connections.some((c) => c.scopes.includes(WRITE));
  const end = async (id: string, said: TranslationKey = 'claude.disconnected') => {
    setBusy(true);
    try {
      await disconnect({ sessionToken, id });
      await refetch();
      onToast(tr(said));
      return true;
    } catch (err) {
      onToast(friendlyError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-card">
      <h2 className="settings-card__title" ref={title} tabIndex={-1}>
        <Sparkles size={16} />
        <span>Claude</span>
        <span className={`claude-state ${connected ? 'is-on' : ''}`}>{tr(connected ? 'claude.connected' : 'claude.notConnected')}</span>
      </h2>
      <p className="muted-hint">{tr('claude.about')}</p>
      <Suggestions sessionToken={sessionToken} onToast={onToast} />

      <a className={`btn ${connected ? 'btn--secondary' : 'btn--primary'} claude-add`} href={addToClaudeUrl(data.url)} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={15} /><span>{tr('claude.add')}</span>
      </a>

      <div className="claude-url">
        <label htmlFor="claude-url">{tr('claude.url')}</label>
        <input id="claude-url" className="field-input" readOnly value={data.url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn--secondary" onClick={() => void copyText(data.url, tr('claude.urlCopied'), onToast)}>
          <Copy size={15} /><span>{tr('common.copy')}</span>
        </button>
      </div>

      <details className="claude-how" open={!connected}>
        <summary>{tr('claude.how')}</summary>
        <ol>
          {(['claude.step1', 'claude.step2', 'claude.step3', 'claude.step4'] as const).map((key) => <li key={key}>{tr(key)}</li>)}
        </ol>
        <p className="muted-hint">{tr('claude.byHand')}</p>
      </details>

      {connected && (
        <>
          <h3 className="settings-subheading">{tr('claude.connections')}</h3>
          <ul className="claude-list">
            {data.connections.map((c) => (
              <li key={c.id}>
                <span>
                  <strong>{c.name}</strong>
                  <span className="muted-hint">
                    {c.host} · {tr('claude.allowedAt', { when: shortTime(c.createdAt, lang) })} · {c.lastUsedAt ? tr('claude.lastUsed', { when: shortTime(c.lastUsedAt, lang) }) : tr('claude.neverUsed')}
                  </span>
                  <span className="muted-hint">{tr(c.scopes.includes(WRITE) ? 'claude.mayAll' : c.scopes.includes('beruang.notes.write') ? 'claude.mayBoth' : 'claude.mayRead')}</span>
                  {!c.scopes.includes(WRITE) && <span className="muted-hint">{tr('claude.renewWhy')}</span>}
                </span>
                <span className="claude-list__actions">
                {!c.scopes.includes(WRITE) && (
                  <button type="button" className="btn btn--secondary btn--sm" aria-label={`${tr('claude.renew')}: ${c.name}`} onClick={() => setRenewing(c)}>
                    <KeyRound size={14} aria-hidden="true" /><span>{tr('claude.renew')}</span>
                  </button>
                )}
                <button type="button" className="btn btn--ghost btn--danger btn--sm" disabled={busy} aria-label={`${tr('claude.disconnect')}: ${c.name}`} onClick={() => void end(c.id)}>
                  <Unplug size={14} /><span>{tr('claude.disconnect')}</span>
                </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <ContextBox sessionToken={sessionToken} label={tr('context.me')} hint={tr('context.meHint')} placeholder={tr('context.mePlaceholder')} onToast={onToast} />

      {data.may && <May sessionToken={sessionToken} may={data.may} writes={writes || !connected} onToast={onToast} />}

      <h3 className="settings-subheading" id="claude-place">{tr('claude.openIn')}</h3>
      <div className="choice-row" role="group" aria-labelledby="claude-place">
        {(['browser', 'desktop'] as ClaudePlace[]).map((p) => (
          <button key={p} type="button" className="choice" aria-pressed={place === p} onClick={() => setPlace(p)}>{tr(p === 'browser' ? 'claude.inBrowser' : 'claude.inDesktop')}</button>
        ))}
      </div>

      <InClaudeCode url={data.url} onToast={onToast} />

      <details className="claude-how" onToggle={(e) => setShowActivity(e.currentTarget.open)}>
        <summary>{tr('claude.activity')}</summary>
        {showActivity && <ClaudeActivity sessionToken={sessionToken} onOpenItem={onOpenItem} onToast={onToast} />}
      </details>
      {renewing && <Renew connection={renewing} busy={busy} onClose={() => setRenewing(null)} onEnd={() => end(renewing.id, 'claude.renewed')} />}
    </div>
  );
}

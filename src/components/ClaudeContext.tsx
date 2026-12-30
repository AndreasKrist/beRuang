import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpenText, Check, Pencil, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT } from '../i18n/translations';
import type { ShowToast } from '../types/workspace';
import { CONTEXT_CHARS } from '../utils/claudeContext';
import { friendlyError } from '../utils/friendlyError';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { AutoField } from './AutoField';
import { useClaudeStatus } from './AskClaude';
import { shortTime } from './ClaudeParts';
import { StudioDialog } from './StudioDialog';

/* What someone writes for Claude about themself and about a space, and what Claude suggests for it: convex/claudeContext.ts */

const qGet = makeFunctionReference<'query'>('claudeContext:get');
const qWaiting = makeFunctionReference<'query'>('claudeContext:waiting');
const mSet = makeFunctionReference<'mutation'>('claudeContext:set');
const mDecide = makeFunctionReference<'mutation'>('claudeContext:decide');

interface Text { text: string; updatedAt: number }
interface Suggestion { id: string; spaceId: string | null; spaceName: string | null; text: string; replaces: string; reason: string; clientName: string; createdAt: number }
type Decided = { status: 'accepted'; before: string; updatedAt: number } | { status: 'rejected' | 'changed' | 'full' | 'gone' };
interface Props { sessionToken: string; onToast: ShowToast }

const PAUSE_MS = 1500;

/** One text, saved by itself after a pause and when it is left. */
export function ContextBox({ sessionToken, spaceId, label, hint, placeholder, onToast }: Props & { spaceId?: string; label: string; hint: string; placeholder: string }) {
  const tr = useT();
  const id = `context-${spaceId ?? 'me'}`;
  const { data, refetch } = useResilientQuery<Text | null>(qGet, 'claudeContext:get', { sessionToken, ...(spaceId ? { spaceId } : {}) });
  const set = useResilientMutation<Text & { saved: boolean }>(mSet, 'claudeContext:set');
  /** What is typed here and not saved yet. Null when the box shows what the server has. */
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  /** Changed somewhere else while someone typed here: both are shown, and the person chooses. */
  const [other, setOther] = useState<Text | null>(null);
  const now = useRef({ draft, base: 0, busy: false, other, gone: false });
  now.current.draft = draft;
  now.current.other = other;
  // The version this text started from: the one on screen when the first letter was typed.
  if (draft === null && data) now.current.base = data.updatedAt;
  const most = spaceId ? CONTEXT_CHARS.space : CONTEXT_CHARS.me;

  const save = useCallback(async () => {
    const it = now.current;
    if (it.draft === null || it.busy || it.other) return;
    const text = it.draft;
    it.busy = true;
    setState('saving');
    try {
      const got = await set({ sessionToken, ...(spaceId ? { spaceId } : {}), text, base: it.base });
      if (!got.saved) { setOther(got); setState(''); return; }
      it.base = got.updatedAt;
      await refetch();
      if (it.draft === text) setDraft(null);
      setState('saved');
      // Typed while this was on its way, and closed since: nobody else would send it.
      if (it.gone && it.draft !== text) { it.busy = false; void latest.current(); }
    } catch (err) {
      setState('');
      onToast(friendlyError(err));
    } finally {
      it.busy = false;
    }
  }, [set, sessionToken, spaceId, refetch, onToast]);
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    if (draft === null || other) return;
    const timer = window.setTimeout(() => void latest.current(), PAUSE_MS);
    return () => window.clearTimeout(timer);
    // Also after a save, when something was typed while it was on its way.
  }, [draft, other, state]);
  // Closing the box is no reason to lose a sentence.
  useEffect(() => {
    now.current.gone = false;
    return () => { now.current.gone = true; void latest.current(); };
  }, []);

  if (!data) return <p className="muted-hint">{tr('common.loading')}</p>;
  const text = draft ?? data.text;
  return (
    <div className="context-box">
      <label htmlFor={id}>{label}</label>
      <p className="muted-hint" id={`${id}-hint`}>{hint}</p>
      <AutoField id={id} className="field-input" aria-describedby={`${id}-hint`} maxLength={most} placeholder={placeholder} value={text}
        onChange={(e) => { setDraft(e.target.value); setState(''); }} onBlur={() => void save()} />
      <div className="context-box__foot">
        <span className="muted-hint" role="status">{state === 'saving' ? tr('context.saving') : state === 'saved' && draft === null ? tr('context.saved') : ''}</span>
        <span className="muted-hint">{text.length.toLocaleString()} / {most.toLocaleString()}</span>
      </div>
      {other && (
        <div className="context-other" role="alert">
          <p><strong>{tr('context.changedElsewhere')}</strong></p>
          <blockquote>{other.text || tr('context.empty')}</blockquote>
          <div className="context-actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => { now.current.base = other.updatedAt; now.current.other = null; setOther(null); void save(); }}>{tr('context.keepMine')}</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setOther(null); setDraft(null); }}>{tr('context.takeOther')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ sessionToken, suggestion: s, onToast, onAnswered }: Props & { suggestion: Suggestion; onAnswered: () => Promise<void> }) {
  const tr = useT();
  const [lang] = useLanguage();
  const decide = useResilientMutation<Decided>(mDecide, 'claudeContext:decide');
  const set = useResilientMutation(mSet, 'claudeContext:set');
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = s.spaceId === null ? tr('context.suggestsMe', { name: s.clientName }) : tr('context.suggestsSpace', { name: s.clientName, space: s.spaceName || tr('common.untitled') });

  const answer = async (accept: boolean) => {
    setBusy(true);
    try {
      const got = await decide({ sessionToken, id: s.id, accept, ...(accept && edited !== null ? { text: edited } : {}) });
      if (got.status === 'accepted') {
        const { before, updatedAt } = got;
        onToast(tr('context.accepted'), () => {
          void set({ sessionToken, ...(s.spaceId ? { spaceId: s.spaceId } : {}), text: before, base: updatedAt }).then(() => onToast(tr('claude.undone')), (err) => onToast(friendlyError(err)));
        });
      } else onToast(tr(`context.${got.status}`));
      if (got.status !== 'changed' && got.status !== 'full') { await onAnswered(); return; }
    } catch (err) {
      onToast(friendlyError(err));
    }
    setBusy(false);
  };
  return (
    <article className="context-card" aria-label={title}>
      <h3>{title}</h3>
      <p className="muted-hint">{tr('context.why', { reason: s.reason })} · <time dateTime={new Date(s.createdAt).toISOString()}>{shortTime(s.createdAt, lang)}</time></p>
      {s.replaces && <><p className="context-card__part">{tr('context.old')}</p><blockquote><del>{s.replaces}</del></blockquote></>}
      <p className="context-card__part">{tr(s.replaces ? 'context.new' : 'context.added')}</p>
      {edited === null
        ? <blockquote>{s.text}</blockquote>
        : <AutoField className="field-input" aria-label={tr('context.editLabel')} maxLength={CONTEXT_CHARS.space} value={edited} autoFocus onChange={(e) => setEdited(e.target.value)} />}
      <div className="context-actions">
        <button type="button" className="btn btn--primary btn--sm" disabled={busy || edited?.trim() === ''} onClick={() => void answer(true)}>
          <Check size={14} aria-hidden="true" /><span>{tr('context.accept')}</span>
        </button>
        {edited === null && (
          <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => setEdited(s.text)}>
            <Pencil size={14} aria-hidden="true" /><span>{tr('context.edit')}</span>
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void answer(false)}>
          <X size={14} aria-hidden="true" /><span>{tr('context.reject')}</span>
        </button>
      </div>
    </article>
  );
}

/** What Claude would like to add or change. The text only changes when someone accepts it. */
export function Suggestions({ sessionToken, spaceId, onToast }: Props & { spaceId?: string }) {
  const tr = useT();
  const { data, refetch } = useResilientQuery<Suggestion[] | null>(qWaiting, 'claudeContext:waiting', { sessionToken, ...(spaceId ? { spaceId } : {}) });
  if (!data?.length) return null;
  return (
    <section className="context-cards" aria-label={tr('context.waiting')}>
      {data.map((s) => <Card key={s.id} sessionToken={sessionToken} suggestion={s} onToast={onToast} onAnswered={refetch} />)}
    </section>
  );
}

/** In the form of a space: opens its brief. */
export function SpaceBrief({ sessionToken, space, onToast }: Props & { space: { id: string; name: string } }) {
  const tr = useT();
  const { data } = useClaudeStatus(sessionToken);
  const [open, setOpen] = useState(false);
  if (!data?.available) return null;
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="btn btn--secondary btn--sm space-form-brief" onClick={() => setOpen(true)}>
        <BookOpenText size={14} aria-hidden="true" /><span>{tr('context.brief')}</span>
      </button>
      {open && (
        <StudioDialog className="note-sheet note-sheet--wide" aria-labelledby="space-brief" onCancel={close} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }}>
          <div className="note-sheet-content">
            <header>
              <h3 id="space-brief">{tr('context.briefOf', { space: space.name })}</h3>
              <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={close}><X size={20} /></button>
            </header>
            <Suggestions sessionToken={sessionToken} spaceId={space.id} onToast={onToast} />
            <ContextBox sessionToken={sessionToken} spaceId={space.id} label={tr('context.brief')} hint={tr('context.briefHint')} placeholder={tr('context.briefPlaceholder')} onToast={onToast} />
          </div>
        </StudioDialog>
      )}
    </>
  );
}

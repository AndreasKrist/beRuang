import React, { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Sparkles, Unplug } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast } from '../types/workspace';
import { copyText } from '../utils/clipboard';
import { friendlyError } from '../utils/friendlyError';
import { addToClaudeUrl, useClaudePlace, type ClaudePlace } from '../utils/openClaude';
import { plainTitle } from '../utils/plainTitle';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { noteKindKey, shortTime, useClaudeStatus, type NoteKind } from './ClaudeParts';

const mDisconnect = makeFunctionReference<'mutation'>('mcpAuth:disconnect');
const qRecent = makeFunctionReference<'query'>('taskNotes:recent');
interface RecentNote { id: string; taskId: string; spaceId: string; kind: NoteKind; title: string; createdAt: number; deleted: boolean }
type OpenTask = (taskId: string, spaceId: string) => void;

/** Asked for only when someone opens it: it reads the last 50 notes. */
function Activity({ sessionToken, onOpenTask }: { sessionToken: string; onOpenTask: OpenTask }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { state } = useWorkspace();
  const { data } = useResilientQuery<RecentNote[] | null>(qRecent, 'taskNotes:recent', { sessionToken });
  if (!data) return <p className="muted-hint">{tr('common.loading')}</p>;
  if (!data.length) return <p className="muted-hint">{tr('claude.noActivity')}</p>;
  return (
    <ul className="claude-list">
      {data.map((n) => {
        const task = state.todos.find((t) => t.id === n.taskId);
        return (
          <li key={n.id}>
            <span>
              <strong>{n.title || tr(noteKindKey(n.kind))}</strong>
              <span className="muted-hint">{shortTime(n.createdAt, lang)}{n.deleted ? ` · ${tr('claude.wasDeleted')}` : ''}</span>
            </span>
            {task && !n.deleted
              ? <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpenTask(n.taskId, task.spaceId)}>{plainTitle(task.title) || tr('common.untitled')}</button>
              : !task && <span className="muted-hint">{tr('claude.taskGone')}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function ClaudeSettingsCard({ sessionToken, focus, onFocused, onOpenTask, onToast }: { sessionToken: string; focus?: boolean; onFocused?: () => void; onOpenTask: OpenTask; onToast: ShowToast }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { data, refetch } = useClaudeStatus(sessionToken);
  const disconnect = useResilientMutation(mDisconnect, 'mcpAuth:disconnect');
  const [place, setPlace] = useClaudePlace();
  const [showActivity, setShowActivity] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const ready = Boolean(data?.available);
  useEffect(() => {
    if (!focus || !ready) return;
    title.current?.scrollIntoView({ block: 'start' });
    title.current?.focus({ preventScroll: true });
    onFocused?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ready]);
  if (!data?.available) return null;

  const connected = data.connections.length > 0;
  const end = async (id: string) => {
    setBusy(true);
    try {
      await disconnect({ sessionToken, id });
      await refetch();
      onToast(tr('claude.disconnected'));
    } catch (err) {
      onToast(friendlyError(err));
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
                  <span className="muted-hint">{tr(c.scopes.includes('beruang.notes.write') ? 'claude.mayBoth' : 'claude.mayRead')}</span>
                </span>
                <button type="button" className="btn btn--ghost btn--danger btn--sm" disabled={busy} aria-label={`${tr('claude.disconnect')}: ${c.name}`} onClick={() => void end(c.id)}>
                  <Unplug size={14} /><span>{tr('claude.disconnect')}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="settings-subheading" id="claude-place">{tr('claude.openIn')}</h3>
      <div className="choice-row" role="group" aria-labelledby="claude-place">
        {(['browser', 'desktop'] as ClaudePlace[]).map((p) => (
          <button key={p} type="button" className="choice" aria-pressed={place === p} onClick={() => setPlace(p)}>{tr(p === 'browser' ? 'claude.inBrowser' : 'claude.inDesktop')}</button>
        ))}
      </div>

      <details className="claude-how" onToggle={(e) => setShowActivity(e.currentTarget.open)}>
        <summary>{tr('claude.activity')}</summary>
        {showActivity && <Activity sessionToken={sessionToken} onOpenTask={onOpenTask} />}
      </details>
    </div>
  );
}

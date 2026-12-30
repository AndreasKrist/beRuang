import React, { useEffect, useState } from 'react';
import { Check, MonitorSmartphone } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useT } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { BrandMark } from './BrandMark';

/* The page Claude sends people to: may it look into beRuang? docs/claude-connector.md */

const qDescribe = makeFunctionReference<'query'>('oauth:describeRequest');
const mAnswer = makeFunctionReference<'mutation'>('oauth:answerRequest');
type Asked = { status: 'unavailable' | 'gone' } | { status: 'open'; name: string; host: string; own: boolean; scopes: string[]; email: string };

const Shell = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <main className="vault-screen">
    <div className="vault-card connect-card">
      <div className="vault-card__body">
        <BrandMark />
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  </main>
);

function Ask({ sessionToken, request, onLeave }: { sessionToken: string; request: string; onLeave: () => void }) {
  const tr = useT();
  const { data, error } = useResilientQuery<Asked | null>(qDescribe, 'oauth:describeRequest', { sessionToken, request });
  const answer = useResilientMutation<{ redirect: string }>(mAnswer, 'oauth:answerRequest');
  // Kept once it was seen: answering uses the request up, and the page shouldn't say so while it is leaving.
  const [asked, setAsked] = useState<Asked | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { if (data && !busy) setAsked(data); }, [data, busy]);

  const say = async (allow: boolean) => {
    setBusy(true);
    setProblem('');
    try {
      const { redirect } = await answer({ sessionToken, request, allow, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined });
      window.location.assign(redirect);
    } catch (err) {
      setProblem(friendlyError(err));
      setBusy(false);
    }
  };

  if (!asked) return <Shell title={tr('connect.loading')}><p className="muted-hint" role="status">{error ? friendlyError(new Error(error)) : tr('common.loading')}</p></Shell>;
  if (asked.status !== 'open') {
    return (
      <Shell title={tr(asked.status === 'gone' ? 'connect.goneTitle' : 'connect.unavailableTitle')}>
        <p>{tr(asked.status === 'gone' ? 'connect.gone' : 'connect.unavailable')}</p>
        <button type="button" className="btn btn--primary btn--full" onClick={onLeave}>{tr('connect.toApp')}</button>
      </Shell>
    );
  }
  const changes = asked.scopes.includes('beruang.write');
  return (
    <Shell title={tr('connect.title', { name: asked.name })}>
      <dl className="connect-facts">
        <div><dt>{tr('connect.goesTo')}</dt><dd>{asked.host}</dd></div>
        <div><dt>{tr('connect.account')}</dt><dd>{asked.email}</dd></div>
      </dl>
      <p>{tr('connect.may')}</p>
      <ul className="connect-may">
        {asked.scopes.includes('beruang.read') && <li><Check size={17} aria-hidden="true" /><span>{tr('connect.mayRead')}</span></li>}
        {asked.scopes.includes('beruang.notes.write') && <li><Check size={17} aria-hidden="true" /><span>{tr('connect.mayWrite')}</span></li>}
        {changes && <li><Check size={17} aria-hidden="true" /><span>{tr('connect.mayChange')}</span></li>}
      </ul>
      {changes && <p className="muted-hint">{tr('connect.mayChoose')}</p>}
      {asked.own && <p className="connect-own"><MonitorSmartphone size={18} aria-hidden="true" /><span>{tr('connect.own')}</span></p>}
      <p className="muted-hint">{tr('connect.privacy')}</p>
      {problem && <p className="connect-problem" role="alert">{problem}</p>}
      <div className="connect-actions">
        <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void say(false)}>{tr('connect.deny')}</button>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void say(true)}>{tr('connect.allow')}</button>
      </div>
    </Shell>
  );
}

export function ConnectPage({ sessionToken, onLeave }: { sessionToken: string | null; onLeave: () => void }) {
  const tr = useT();
  const [request] = useState(() => new URLSearchParams(window.location.search).get('request') ?? '');
  useEffect(() => { document.title = 'beRuang · Claude'; }, []);
  if (sessionToken) return <Ask sessionToken={sessionToken} request={request} onLeave={onLeave} />;
  return (
    <Shell title={tr('connect.unavailableTitle')}>
      <p>{tr('connect.unavailable')}</p>
      <button type="button" className="btn btn--primary btn--full" onClick={onLeave}>{tr('connect.toApp')}</button>
    </Shell>
  );
}

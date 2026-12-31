import React, { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT } from '../i18n/translations';
import type { ShowToast } from '../types/workspace';
import { clockText } from '../utils/clock';
import { friendlyError } from '../utils/friendlyError';
import { TimeField } from './TaskChips';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';

const qGet = makeFunctionReference<'query'>('morningMail:get');
const mSet = makeFunctionReference<'mutation'>('morningMail:set');
interface Morning { available: boolean; confirmed: boolean; on: boolean; minutes: number; timeZone: string | null }

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const pad = (n: number) => String(n).padStart(2, '0');

function useMorning(sessionToken: string) {
  const { data, refetch } = useResilientQuery<Morning | null>(qGet, 'morningMail:get', sessionToken ? { sessionToken } : 'skip');
  const save = useResilientMutation(mSet, 'morningMail:set');
  return {
    data,
    set: async (change: { on?: boolean; minutes?: number }) => {
      if (!data) return;
      await save({ sessionToken, on: data.on, minutes: data.minutes, ...change, timeZone: browserZone() });
      await refetch();
    },
  };
}

/** The morning follows whoever travels: the time zone of this browser goes to the account while the email is on. */
export function MorningMailZone({ sessionToken }: { sessionToken: string }) {
  const { data, set } = useMorning(sessionToken);
  const moved = Boolean(data?.on && data.timeZone !== browserZone());
  useEffect(() => {
    if (moved) void set({}).catch(() => {});
    // One attempt for each time the zone turns out to be different.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);
  return null;
}

export function MorningMailCard({ sessionToken, onToast }: { sessionToken: string; onToast: ShowToast }) {
  const tr = useT();
  const { data, set } = useMorning(sessionToken);
  const [busy, setBusy] = useState(false);
  const [lang] = useLanguage();
  if (!data) return null;
  const can = data.available && data.confirmed;
  const change = async (what: { on?: boolean; minutes?: number }, said?: string) => {
    setBusy(true);
    try {
      await set(what);
      if (said) onToast(said);
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const kept = `${pad(Math.floor(data.minutes / 60))}:${pad(data.minutes % 60)}`;
  const saveTime = (time: string | undefined) => {
    const [h, m] = (time ?? '').split(':').map(Number);
    if (time && time !== kept) void change({ minutes: h * 60 + m }, tr('thoughts.savedStatus'));
  };
  return (
    <div className="settings-card">
      <h2 className="settings-card__title">
        <Mail size={16} />
        <span>{tr('settings.morning')}</span>
      </h2>
      <p className="muted-hint" id="morning-hint">{tr('settings.morningHint')}</p>
      {!can && <p className="muted-hint">{tr(data.available ? 'settings.morningConfirm' : 'settings.morningUnavailable')}</p>}
      <div className="settings-toggle-row">
        <label className={`todo-time ${data.on ? '' : 'is-off'}`}>
          <span>{tr('settings.morningTime')}</span>
          <TimeField disabled={busy || !can || !data.on} value={kept} onChange={saveTime} />
          <span className="muted-hint">{tr('settings.morningZone', { zone: (data.on && data.timeZone ? data.timeZone : browserZone()).replaceAll('_', ' ') })}</span>
        </label>
        <button type="button" role="switch" aria-checked={data.on} aria-label={tr('settings.morning')} aria-describedby="morning-hint" className={`ai-switch-btn ${data.on ? 'is-on' : ''}`} disabled={busy || (!can && !data.on)}
          onClick={() => void change({ on: !data.on }, tr(data.on ? 'settings.morningOff' : 'settings.morningOn', { time: clockText(kept, lang) }))}>
          <span>{data.on ? tr('switch.on') : tr('switch.off')}</span>
        </button>
      </div>
    </div>
  );
}

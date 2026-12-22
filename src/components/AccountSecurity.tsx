import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Mail } from 'lucide-react';
import { useT, type TranslationKey } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast } from '../types/workspace';
import { friendlyError } from '../utils/friendlyError';

const KNOWN: Record<string, TranslationKey> = {
  WRONG_PASSWORD: 'account.wrongPassword',
  SAME_PASSWORD: 'account.samePassword',
  NO_PASSWORD: 'account.googleOnlyNoEmail',
};

/** Confirming the email address and changing the password. */
export function AccountSecurity({ onToast }: { onToast: ShowToast }) {
  const { auth } = useWorkspace();
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const user = auth.user;
  if (!user) return null;

  const resend = async () => {
    setBusy(true);
    try {
      const status = await auth.resendVerification();
      if (status === 'sent') setSent(true);
      onToast(tr(status === 'sent' ? 'account.verificationSent' : status === 'verified' ? 'account.verified' : 'account.verificationUnavailable'));
    } catch (err) {
      onToast(friendlyError(err, tr('auth.errGeneric')));
    } finally {
      setBusy(false);
    }
  };

  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < 8) return setError(tr('auth.errShort'));
    setBusy(true);
    try {
      await auth.changePassword(current, next);
      setCurrent('');
      setNext('');
      setOpen(false);
      onToast(tr('account.passwordChanged'));
    } catch (err) {
      const known = err instanceof Error ? KNOWN[err.message] : undefined;
      setError(known ? tr(known) : friendlyError(err, tr('auth.errGeneric')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="account-security">
      {user.emailVerified ? (
        <p className="account-security__line"><CheckCircle2 size={15} /><span>{tr('account.emailVerified')}</span></p>
      ) : (
        <div className="account-security__line">
          <Mail size={15} />
          <span>{tr('account.emailUnverified')}{auth.emailAvailable === false && ` ${tr('account.verificationUnavailable')}`}</span>
          {auth.emailAvailable !== false && (
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy || sent} onClick={() => void resend()}>
              {tr(sent ? 'account.verificationSent' : 'account.sendVerification')}
            </button>
          )}
        </div>
      )}

      {!user.hasPassword ? (
        <p className="account-security__line">
          <KeyRound size={15} />
          <span>{tr(auth.emailAvailable ? 'account.googleOnly' : 'account.googleOnlyNoEmail')}</span>
        </p>
      ) : !open ? (
        <div className="account-security__line">
          <KeyRound size={15} />
          <span>{tr('account.password')}</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setOpen(true)}>{tr('account.changePassword')}</button>
        </div>
      ) : (
        <form className="account-security__form" noValidate onSubmit={(e) => void change(e)}>
          {/* Tells password managers which account this is. */}
          <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />
          <label>
            <span>{tr('account.currentPassword')}</span>
            <input type="password" className="field-input" autoComplete="current-password" maxLength={128} autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label>
            <span>{tr('auth.newPassword')} {tr('auth.passwordHint')}</span>
            <input type="password" className="field-input" autoComplete="new-password" maxLength={128} value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          {error && <p className="settings-warning-note" role="alert">{error}</p>}
          <div className="confirm-actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setOpen(false); setError(null); setCurrent(''); setNext(''); }}>{tr('common.cancel')}</button>
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !current || !next}>{tr(busy ? 'auth.saving' : 'account.changePassword')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

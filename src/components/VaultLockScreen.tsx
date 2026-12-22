import { watchMedia } from '../utils/media';
import { usePaperTheme } from '../utils/theme';
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { GoogleButton } from './GoogleButton';
import { GrainGlow } from './GrainGlow';
import { Reveal } from './Reveal';
import { useT } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import { DEVELOPER_EMAIL } from '../utils/planLimits';
import '../styles/signin.css';

const Playground = lazy(() => import('./Playground'));
/** The canvas needs empty space on both sides of the form. */
const ROOMY = '(min-width: 1080px) and (min-height: 560px) and (pointer: fine)';

type Mode = 'signin' | 'signup' | 'forgot' | 'reset' | 'confirm';

interface VaultLockScreenProps {
  initialTab?: 'signin' | 'signup';
  /** The admin address: signing in only, no new accounts. */
  adminOnly?: boolean;
  /** From the link in a "forgot password" email. */
  resetToken?: string | null;
  /** Someone opened the link that confirms their email, but isn't signed in here. */
  confirmingEmail?: boolean;
  emailAvailable?: boolean;
  /** Signed up with this address, and the link in the email still has to be opened. */
  pendingEmail?: string;
  pendingNote?: string | null;
  onResendConfirmation: () => Promise<unknown>;
  onSignOut: () => Promise<void>;
  onBack?: () => void;
  onRegister: (name: string, email: string, password: string) => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  onLoginWithGoogle: (idToken: string) => Promise<void>;
  onForgotPassword: (email: string) => Promise<'sent' | 'unavailable'>;
  onResetPassword: (token: string, password: string) => Promise<void>;
  /** The link was used or given up. */
  onResetDone?: () => void;
}

const GOOGLE_CLIENT_ID =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  initialTab = 'signin',
  adminOnly = false,
  resetToken,
  confirmingEmail = false,
  emailAvailable,
  pendingEmail,
  pendingNote,
  onResendConfirmation,
  onSignOut,
  onBack,
  onRegister,
  onLogin,
  onLoginWithGoogle,
  onForgotPassword,
  onResetPassword,
  onResetDone,
}) => {
  usePaperTheme();
  const tr = useT();
  const [chosenMode, setMode] = useState<Mode>(resetToken ? 'reset' : adminOnly ? 'signin' : initialTab);
  const mode: Mode = pendingEmail ? 'confirm' : chosenMode;
  const [resent, setResent] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [linkExpired, setLinkExpired] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleOff, setGoogleOff] = useState(!GOOGLE_CLIENT_ID);
  const signup = mode === 'signup';
  const choosing = mode === 'signin' || mode === 'signup';
  const noReset = mode === 'forgot' && (unavailable || emailAvailable === false);
  const card = useRef<HTMLDivElement>(null);
  const [glow, setGlow] = useState('#FFC928');
  const [roomy, setRoomy] = useState(() => window.matchMedia(ROOMY).matches);
  useEffect(() => {
    const media = window.matchMedia(ROOMY);
    const onChange = () => setRoomy(media.matches);
    return watchMedia(media, onChange);
  }, []);

  const handleGoogle = useCallback(async (idToken: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await onLoginWithGoogle(idToken);
    } catch (err) {
      setError(friendlyError(err, tr('auth.errGoogle')));
    } finally {
      setSubmitting(false);
    }
  }, [onLoginWithGoogle, tr]);

  const switchTo = (next: Mode) => {
    // Asking for a new link stays on this screen.
    if (next === 'signin') onResetDone?.();
    setMode(next);
    setError(null);
    setSentTo(null);
    setLinkExpired(false);
    setPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'confirm') {
      setSubmitting(true);
      setResent(false);
      try {
        await onResendConfirmation();
        setResent(true);
      } catch (err) {
        setError(friendlyError(err, tr('auth.errGeneric')));
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const email = emailInput.trim();

    if (choosing && (!email || !password.trim())) return setError(tr('auth.errEmpty'));
    if (mode !== 'reset' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setError(tr('auth.errEmail'));
    if ((signup || mode === 'reset') && password.length < 8) return setError(tr('auth.errShort'));

    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        if ((await onForgotPassword(email)) === 'unavailable') setUnavailable(true);
        else setSentTo(email);
        return;
      }
      if (mode === 'reset') {
        await onResetPassword(resetToken ?? '', password);
        onResetDone?.();
      } else if (signup) {
        await onRegister(nameInput.trim() || email.split('@')[0], email, password);
      } else {
        await onLogin(email, password);
      }
      setPassword('');
    } catch (err) {
      if (err instanceof Error && err.message === 'EXPIRED_LINK') setLinkExpired(true);
      else setError(friendlyError(err, tr(signup ? 'auth.errSignUp' : mode === 'signin' ? 'auth.errSignIn' : 'auth.errGeneric')));
    } finally {
      setSubmitting(false);
    }
  };

  const title = { signin: adminOnly ? 'auth.adminTitle' : 'auth.welcomeBack', signup: 'auth.createTitle', forgot: 'auth.forgotTitle', reset: 'auth.resetTitle', confirm: 'auth.confirmTitle' } as const;
  const intro = { signin: adminOnly ? 'auth.adminIntro' : confirmingEmail ? 'auth.verifySignIn' : 'auth.intro', signup: 'auth.intro', forgot: 'auth.forgotIntro', reset: 'auth.resetIntro', confirm: 'auth.confirmIntro' } as const;
  const action = { signin: 'auth.signIn', signup: 'auth.createAccount', forgot: 'auth.sendLink', reset: 'auth.savePassword', confirm: 'auth.confirmAgain' } as const;
  const working = { signin: 'auth.signingIn', signup: 'auth.creating', forgot: 'auth.sending', reset: 'auth.saving', confirm: 'auth.sending' } as const;

  return (
    <div className="vault-screen vault-auth">
      {onBack && (
        <div className="vault-back-row">
          <button type="button" className="btn btn--secondary btn--sm" aria-label={tr('auth.back')} onClick={onBack}>
            <ArrowLeft size={14} />
            <span>{tr('auth.back')}</span>
          </button>
        </div>
      )}
      <div className="vault-card" ref={card}>
        <svg className="vault-card__art" viewBox="0 0 456 102" aria-hidden="true">
          <rect width="456" height="102" fill="var(--color-cobalt)" />
          <circle cx="65" cy="57" r="37" fill="var(--color-marigold)" />
          <path d="M0 102V66Q50 44 100 80T200 102Z" fill="var(--color-ink)" />
          <path d="M83 102V84h24V64h24V44h24V24h24V0h54v102Z" fill="var(--color-paper)" />
          <path d="M173 102V74a74 74 0 0 1 148 0v28Z" fill="var(--color-vermilion)" />
          <path d="M198 102V74a49 49 0 0 1 98 0v28Z" fill="var(--color-marigold)" />
          <path d="M223 102V74a24 24 0 0 1 48 0v28Z" fill="var(--color-ink)" />
          <path d="M308 102V0h148v102Z" fill="var(--color-paper)" />
          <path d="M308 0a74 74 0 0 0 148 0Z" fill="var(--color-mint)" />
          <circle cx="382" cy="6" r="34" fill="var(--color-ink)" />
          <path d="M287 102a58 58 0 0 1 116 0M384 102a72 72 0 0 1 72-72v72Z" fill="var(--color-cobalt)" />
          <path d="M410 102a46 46 0 0 1 46-46m-24 46a24 24 0 0 1 24-24" stroke="var(--color-paper)" strokeWidth="8" fill="none" />
        </svg>

        <div className="vault-card__body vault-card__body--film">
          <GrainGlow color={glow} />
          {/* Phones only: the same shapes hang from the top edge, without a frame. */}
          <svg className="vault-hanging" viewBox="0 0 393 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
            <g>
              <path d="M0 0h92v132a46 46 0 0 1-92 0z" fill="var(--color-cobalt)" />
              <circle cx="46" cy="132" r="27" stroke="var(--color-paper)" strokeWidth="8" fill="none" />
              <circle cx="46" cy="132" r="9" fill="var(--color-paper)" />
            </g>
            <g>
              <path d="M96 0h164v126a82 82 0 0 1-164 0z" fill="var(--color-vermilion)" />
              <path d="M124 0h108v126a54 54 0 0 1-108 0z" fill="var(--color-marigold)" />
              <path d="M152 0h52v126a26 26 0 0 1-52 0z" fill="var(--color-ink)" />
            </g>
            <g>
              <path d="M264 0h84v112a42 42 0 0 1-84 0z" fill="var(--color-mint)" />
              <circle cx="306" cy="112" r="19" fill="var(--color-ink)" />
            </g>
            <g>
              <path d="M352 0h92v148a46 46 0 0 1-92 0z" fill="var(--color-cobalt)" />
              <circle cx="398" cy="148" r="24" fill="var(--color-marigold)" />
            </g>
          </svg>
          <div className="vault-card__brand">
            <BrandMark />
            <span className="vault-lock-badge">
              <LockKeyhole size={13} />
              <span>{tr(adminOnly ? 'auth.adminOnly' : 'auth.privateSpace')}</span>
            </span>
          </div>

          <div className="vault-card__intro">
            <h1 key={mode} className="label-in">{tr(title[mode])}</h1>
            <p className="muted-hint">{tr(intro[mode], { email: pendingEmail ?? '' })}</p>
          </div>

          {choosing && <Reveal open={!googleOff}>
            <div className="vault-google-wrap">
              {GOOGLE_CLIENT_ID && (
                <GoogleButton
                  clientId={GOOGLE_CLIENT_ID}
                  onCredential={handleGoogle}
                  onUnavailable={() => setGoogleOff(true)}
                />
              )}
              <div className="vault-divider">
                <span>{tr('auth.orEmail')}</span>
              </div>
            </div>
          </Reveal>}

          {choosing && !adminOnly && (
            <div className="auth-mode-tabs glass" role="group" aria-label={tr('auth.mode')} data-mode={mode}>
              <button type="button" aria-pressed={!signup} className="auth-mode-tab" onClick={() => switchTo('signin')}>
                {tr('auth.signIn')}
              </button>
              <button type="button" aria-pressed={signup} className="auth-mode-tab" onClick={() => switchTo('signup')}>
                {tr('auth.createAccount')}
              </button>
            </div>
          )}

          <form className="vault-form" noValidate onSubmit={handleSubmit}>
            {/* Only there when signing up. Hidden but present, people and password managers put the email in it. */}
            {signup && (
              <label className="vault-field">
                <span>{tr('auth.name')}</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder={tr('auth.namePlaceholder')}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  autoComplete="name"
                />
              </label>
            )}

            {mode !== 'reset' && mode !== 'confirm' && !sentTo && !noReset && (
              <label className="vault-field">
                <span>{tr('auth.email')}</span>
                <input
                  type="email"
                  className="field-input"
                  placeholder={tr('auth.emailPlaceholder')}
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  autoComplete="email"
                  required
                />
              </label>
            )}

            {mode !== 'forgot' && mode !== 'confirm' && !linkExpired && (
              <label className="vault-field">
                <span>
                  {tr(mode === 'reset' ? 'auth.newPassword' : 'auth.password')}{' '}
                  {mode !== 'signin' && <span>{tr('auth.passwordHint')}</span>}
                </span>
                <div className="password-input-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="field-input"
                    placeholder={tr('auth.passwordPlaceholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                  />
                  <button
                    type="button"
                    className="icon-btn password-toggle"
                    aria-label={tr(showPassword ? 'auth.hidePassword' : 'auth.showPassword')}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
            )}

            {mode === 'confirm' && (resent || pendingNote) && (
              <p className="vault-note" role="status">{resent ? tr('account.verificationSent') : pendingNote}</p>
            )}
            {sentTo && <p className="vault-note" role="status">{tr('auth.linkSent', { email: sentTo })}</p>}
            {noReset && <p className="vault-note" role="status">{tr('auth.resetUnavailable', { email: DEVELOPER_EMAIL })}</p>}
            {linkExpired && <p className="vault-note" role="alert">{tr('auth.linkExpired')}</p>}

            <Reveal open={!!error} role="alert">
              <div className="vault-error">{error}</div>
            </Reveal>

            {linkExpired ? (
              <button type="button" className="btn btn--primary btn--full vault-submit" onClick={() => switchTo('forgot')}>
                <span>{tr('auth.newLink')}</span>
                <ArrowRight size={16} />
              </button>
            ) : !sentTo && !noReset && (
              <button type="submit" className="btn btn--primary btn--full vault-submit" disabled={submitting}>
                <span key={mode + submitting} className="label-in">{tr((submitting ? working : action)[mode])}</span>
                <ArrowRight size={16} />
              </button>
            )}
            {mode === 'confirm' ? (
              <button type="button" className="vault-text-link" onClick={() => { switchTo('signup'); void onSignOut(); }}>{tr('auth.confirmOther')}</button>
            ) : mode === 'signin' ? (
              <button type="button" className="vault-text-link" onClick={() => switchTo('forgot')}>{tr('auth.forgot')}</button>
            ) : !choosing && (
              <button type="button" className="vault-text-link" onClick={() => switchTo('signin')}>{tr('auth.backToSignIn')}</button>
            )}
          </form>

          <footer className="vault-legal-links">
            <a href="/privacy">{tr('auth.privacy')}</a>
            <a href="/terms">{tr('auth.terms')}</a>
          </footer>
        </div>
      </div>
      {roomy && choosing && !adminOnly && (
        <Suspense fallback={null}>
          <Playground card={card} glow={glow} onGlow={setGlow} onStart={() => switchTo('signup')} />
        </Suspense>
      )}
    </div>
  );
};

import { watchMedia } from '../utils/media';
import { usePaperTheme } from '../utils/theme';
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { GoogleButton } from './GoogleButton';
import { GrainGlow } from './GrainGlow';
import { Reveal } from './Reveal';
import { friendlyError } from '../utils/friendlyError';
import '../styles/signin.css';

const Playground = lazy(() => import('./Playground'));
/** The canvas needs empty space on both sides of the form. */
const ROOMY = '(min-width: 1080px) and (min-height: 560px) and (pointer: fine)';

interface VaultLockScreenProps {
  initialTab?: 'signin' | 'signup';
  onBack?: () => void;
  onRegister: (name: string, email: string, password: string) => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  onLoginWithGoogle: (idToken: string) => Promise<void>;
}

const GOOGLE_CLIENT_ID =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  initialTab = 'signin',
  onBack,
  onRegister,
  onLogin,
  onLoginWithGoogle,
}) => {
  usePaperTheme();
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>(initialTab);
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleOff, setGoogleOff] = useState(!GOOGLE_CLIENT_ID);
  const signup = authTab === 'signup';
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
      setError(friendlyError(err, 'Google sign-in didn’t work. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }, [onLoginWithGoogle]);

  const switchTo = (tab: 'signin' | 'signup') => {
    setAuthTab(tab);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!emailInput.trim() || !password.trim()) {
      setError('Enter your email and password.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailInput.trim())) {
      setError('Check your email address. It should look like you@email.com.');
      return;
    }

    setSubmitting(true);
    try {
      if (authTab === 'signup') {
        if (password.length < 8) {
          setError('Password must be at least 8 characters.');
          setSubmitting(false);
          return;
        }
        await onRegister(nameInput.trim() || emailInput.split('@')[0], emailInput, password);
        setPassword('');
      } else {
        await onLogin(emailInput, password);
        setPassword('');
      }
    } catch (err) {
      setError(friendlyError(err, authTab === 'signup'
        ? 'We couldn’t create your account. Please try again.'
        : 'We couldn’t sign you in. Check your email and password, then try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="vault-screen vault-auth">
      {onBack && (
        <div className="vault-back-row">
          <button type="button" className="btn btn--secondary btn--sm" aria-label="Back to beRuang" onClick={onBack}>
            <ArrowLeft size={14} />
            <span>Back to beRuang</span>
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
              <span>Private space</span>
            </span>
          </div>

          <div className="vault-card__intro">
            <h1 className="swap">
              <span data-on={!signup || undefined} aria-hidden={signup}>Welcome back</span>
              <span data-on={signup || undefined} aria-hidden={!signup}>Create your account</span>
            </h1>
            <p className="muted-hint">Open up your space.</p>
          </div>

          <Reveal open={!googleOff}>
            <div className="vault-google-wrap">
              {GOOGLE_CLIENT_ID && (
                <GoogleButton
                  clientId={GOOGLE_CLIENT_ID}
                  onCredential={handleGoogle}
                  onUnavailable={() => setGoogleOff(true)}
                />
              )}
              <div className="vault-divider">
                <span>or with email</span>
              </div>
            </div>
          </Reveal>

          <div className="auth-mode-tabs glass" role="group" aria-label="Account mode" data-mode={authTab}>
            <button type="button" aria-pressed={!signup} className="auth-mode-tab" onClick={() => switchTo('signin')}>
              Sign in
            </button>
            <button type="button" aria-pressed={signup} className="auth-mode-tab" onClick={() => switchTo('signup')}>
              Create account
            </button>
          </div>

          <form className="vault-form" noValidate onSubmit={handleSubmit}>
            <Reveal open={signup}>
              <label className="vault-field">
                <span>Your name</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder="e.g. Andre"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  autoComplete="name"
                />
              </label>
            </Reveal>

            <label className="vault-field">
              <span>Email</span>
              <input
                type="email"
                className="field-input"
                placeholder="you@email.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                autoComplete="email"
                required
              />
            </label>

            <label className="vault-field">
              <span>
                Password <span className="fade-in-out" data-on={signup || undefined} aria-hidden={!signup}>(at least 8 characters)</span>
              </span>
              <div className="password-input-wrap">
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="field-input"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                  required
                />
                <button
                  type="button"
                  className="icon-btn password-toggle"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <Reveal open={!!error} role="alert">
              <div className="vault-error">{error}</div>
            </Reveal>

            <button
              type="submit"
              className="btn btn--primary btn--full vault-submit"
              disabled={submitting}
            >
              <span key={authTab + submitting} className="label-in">
                {submitting
                  ? signup ? 'Creating your account…' : 'Signing in…'
                  : signup ? 'Create account' : 'Sign in'}
              </span>
              <ArrowRight size={16} />
            </button>
          </form>

          <footer className="vault-legal-links">
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Service</a>
          </footer>
        </div>
      </div>
      {roomy && (
        <Suspense fallback={null}>
          <Playground card={card} glow={glow} onGlow={setGlow} onStart={() => switchTo('signup')} />
        </Suspense>
      )}
    </div>
  );
};

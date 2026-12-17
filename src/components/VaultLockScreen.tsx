import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { friendlyError } from '../utils/friendlyError';

interface VaultLockScreenProps {
  onRegister: (name: string, email: string, password: string) => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  onLoginWithGoogle: (idToken: string) => Promise<void>;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: Record<string, string | number>
          ) => void;
        };
      };
    };
  }
}

const GOOGLE_CLIENT_ID =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  onRegister,
  onLogin,
  onLoginWithGoogle,
}) => {
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;

    let cancelled = false;
    let observer: ResizeObserver | undefined;
    const initGoogle = () => {
      if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (response) => {
          if (!response.credential) return;
          setError(null);
          setSubmitting(true);
          try {
            await onLoginWithGoogle(response.credential);
          } catch (err) {
            setError(friendlyError(err, 'Google sign-in didn’t work. Please try again.'));
          } finally {
            setSubmitting(false);
          }
        },
      });
      const slot = googleBtnRef.current;
      let renderedWidth = 0;
      const render = () => {
        const width = Math.min(400, slot.clientWidth);
        if (!width || width === renderedWidth) return;
        renderedWidth = width;
        slot.replaceChildren();
        window.google?.accounts?.id?.renderButton(slot, {
          theme: 'outline',
          size: 'large',
          shape: 'rectangular',
          width,
          text: 'continue_with',
        });
      };
      render();
      observer = new ResizeObserver(render);
      observer.observe(slot);
    };

    if (window.google?.accounts?.id) {
      initGoogle();
      return () => {
        cancelled = true;
        observer?.disconnect();
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGoogle;
    document.head.appendChild(script);

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [onLoginWithGoogle]);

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
      } else {
        await onLogin(emailInput, password);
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
    <div className="vault-screen">
      <div className="vault-card">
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

        <div className="vault-card__body">
          <div className="vault-card__brand">
            <BrandMark />
            <span className="vault-lock-badge">
              <LockKeyhole size={13} />
              <span>Private space</span>
            </span>
          </div>

          <div className="vault-card__intro">
            <h1>{authTab === 'signin' ? 'Welcome back' : 'Create your account'}</h1>
            <p className="muted-hint">One place for your notes, tasks, photos and ideas, on every device.</p>
          </div>

          {GOOGLE_CLIENT_ID && (
            <div className="vault-google-wrap">
              <div ref={googleBtnRef} className="vault-google-slot" />
              <div className="vault-divider">
                <span>or with email</span>
              </div>
            </div>
          )}

          <div className="auth-mode-tabs" role="group" aria-label="Account mode">
            <button
              type="button"
              aria-pressed={authTab === 'signin'}
              className={`auth-mode-tab ${authTab === 'signin' ? 'is-active' : ''}`}
              onClick={() => {
                setAuthTab('signin');
                setError(null);
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              aria-pressed={authTab === 'signup'}
              className={`auth-mode-tab ${authTab === 'signup' ? 'is-active' : ''}`}
              onClick={() => {
                setAuthTab('signup');
                setError(null);
              }}
            >
              Create account
            </button>
          </div>

          <form className="vault-form" noValidate onSubmit={handleSubmit}>
            {authTab === 'signup' && (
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
            )}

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
              <span>{authTab === 'signup' ? 'Password (min 8 characters)' : 'Password'}</span>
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

            {error && (
              <div className="vault-error" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn--primary btn--full vault-submit"
              disabled={submitting}
            >
              <span>
                {submitting
                  ? authTab === 'signup'
                    ? 'Creating your account…'
                    : 'Signing in…'
                  : authTab === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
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
    </div>
  );
};

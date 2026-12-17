import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Sparkles } from 'lucide-react';
import { BrandMark } from './BrandMark';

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
            setError(err instanceof Error ? err.message : 'Google sign-in failed.');
          } finally {
            setSubmitting(false);
          }
        },
      });
      googleBtnRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        width: 340,
        text: 'continue_with',
      });
    };

    if (window.google?.accounts?.id) {
      initGoogle();
      return () => {
        cancelled = true;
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
    };
  }, [onLoginWithGoogle]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!emailInput.trim() || !password.trim()) {
      setError('Enter your email and password.');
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
      setError(err instanceof Error ? err.message : 'Could not sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="vault-screen">
      <div className="vault-card">
        <div className="vault-card__art" aria-hidden="true">
          <div className="vault-shape vault-shape--cobalt" />
          <div className="vault-shape vault-shape--vermilion" />
          <div className="vault-shape vault-shape--marigold" />
          <div className="vault-shape vault-shape--mint" />
        </div>

        <div className="vault-card__body">
          <div className="vault-card__brand">
            <BrandMark />
            <span className="vault-lock-badge">
              <Sparkles size={13} />
              <span>Private space</span>
            </span>
          </div>

          <div className="vault-card__intro">
            <h1>Your personal creative studio</h1>
            <p className="muted-hint">
              Everyone gets their own private spaces, moodboards, drawings, notes, tasks, and
              commonplace vault — synced live across devices.
            </p>
          </div>

          {GOOGLE_CLIENT_ID && (
            <div className="vault-google-wrap">
              <div ref={googleBtnRef} className="vault-google-slot" />
              <div className="vault-divider">
                <span>or with email</span>
              </div>
            </div>
          )}

          <div className="auth-mode-tabs" role="tablist" aria-label="Account mode">
            <button
              type="button"
              role="tab"
              aria-selected={authTab === 'signin'}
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
              role="tab"
              aria-selected={authTab === 'signup'}
              className={`auth-mode-tab ${authTab === 'signup' ? 'is-active' : ''}`}
              onClick={() => {
                setAuthTab('signup');
                setError(null);
              }}
            >
              Create account
            </button>
          </div>

          <form className="vault-form" onSubmit={handleSubmit}>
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
                  placeholder="Enter password..."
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
                    ? 'Creating workspace...'
                    : 'Signing in...'
                  : authTab === 'signup'
                  ? 'Create my beRuang'
                  : 'Sign in to beRuang'}
              </span>
              <ArrowRight size={16} />
            </button>
          </form>

          <footer className="vault-legal-links">
            <a href="/privacy.html">Privacy Policy</a>
            <a href="/terms.html">Terms of Service</a>
          </footer>
        </div>
      </div>
    </div>
  );
};

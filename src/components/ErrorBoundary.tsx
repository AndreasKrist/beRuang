import React from 'react';
import { BrandMark } from './BrandMark';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('beRuang ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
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
              <BrandMark />
              <div className="vault-card__intro">
                <h1>Something went sideways</h1>
                <p className="muted-hint">
                  Your saved spaces and notes are safe in the cloud. Reload to get right back to
                  your workspace.
                </p>
              </div>
              <div className="vault-error" role="alert">
                {this.state.message}
              </div>
              <button
                type="button"
                className="btn btn--primary btn--full vault-submit"
                onClick={() => window.location.reload()}
              >
                Reload beRuang
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

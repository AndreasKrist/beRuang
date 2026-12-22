import { t } from '../i18n/translations';
import React from 'react';
import { StudioStatusPage } from './StudioStatusPage';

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
      message: error?.message || t('status.unknown'),
    };
  }

  componentDidCatch(error: Error) {
    console.error('beRuang ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <StudioStatusPage
          kind="error"
          errorDetail={this.state.message}
          onPrimaryAction={() => window.location.reload()}
          onSecondaryAction={() => {
            window.location.href = '/';
          }}
        />
      );
    }
    return this.props.children;
  }
}

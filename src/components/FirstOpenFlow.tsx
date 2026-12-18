import React, { useState } from 'react';
import { ArrowRight, Send, Smartphone, Laptop, Tablet } from 'lucide-react';
import { useT } from '../i18n/translations';
import { BearPrompt } from './BearMascot';

interface FirstOpenFlowProps {
  onSaveFirstThought: (text: string) => void;
  onFinish: () => void;
}

function detectPlatform(): 'android' | 'ios' | 'desktop' {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  return 'desktop';
}

export const FirstOpenFlow: React.FC<FirstOpenFlowProps> = ({
  onSaveFirstThought,
  onFinish,
}) => {
  const tr = useT();
  const [step, setStep] = useState<1 | 2>(1);
  const [thought, setThought] = useState('');
  const platform = detectPlatform();

  const handleStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (thought.trim()) {
      onSaveFirstThought(thought.trim());
    }
    setStep(2);
  };

  return (
    <div className="onboarding-screen">
      <div className="onboarding-card">
        {step === 1 ? (
          <form className="onboarding-form" onSubmit={handleStep1}>
            <BearPrompt mood="happy" size={56} line={tr('bear.firstOpen')} />
            <textarea
              className="capture-textarea"
              rows={3}
              autoFocus
              maxLength={5000}
              placeholder={tr('onboarding.placeholder')}
              aria-label={tr('onboarding.placeholder')}
              value={thought}
              onChange={(e) => setThought(e.target.value)}
            />
            <div className="onboarding-actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setStep(2)}
              >
                {tr('onboarding.skip')}
              </button>
              <button type="submit" className="btn btn--primary" disabled={!thought.trim()}>
                <Send size={15} />
                <span>{tr('onboarding.saveFirst')}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="onboarding-form">
            <BearPrompt mood="curious" size={56} line={tr('bear.showShare')} />

            <div className="onboarding-tip-box">
              <div className="onboarding-tip-box__icon">
                {platform === 'android' ? (
                  <Smartphone size={22} />
                ) : platform === 'ios' ? (
                  <Tablet size={22} />
                ) : (
                  <Laptop size={22} />
                )}
              </div>
              <p>
                {platform === 'android'
                  ? tr('onboarding.androidHint')
                  : platform === 'ios'
                    ? tr('onboarding.iosHint')
                    : tr('onboarding.desktopHint')}
              </p>
            </div>

            <div className="onboarding-actions">
              <button type="button" className="btn btn--primary" onClick={onFinish}>
                <span>{tr('onboarding.continue')}</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

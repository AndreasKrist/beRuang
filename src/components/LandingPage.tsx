import { usePaperTheme } from '../utils/theme';
import React from 'react';
import { ArrowRight, ArrowUp, Menu, Plus, X } from 'lucide-react';
import { LocalWorkspaceProvider } from '../store/WorkspaceContext';
import { createLandingDemoWorkspace } from './landingProject';
import { BrandMark } from './BrandMark';
import { LandingPricing } from './LandingPricing';
import { usePublicPlans } from '../utils/usePublicPlans';
import { ScrollFeatureStory } from './ScrollFeatureStory';

const LiveProductDemo = React.lazy(async () => ({
  default: (await import('./LiveProductDemo')).LiveProductDemo,
}));

interface LandingPageProps {
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  authenticated?: boolean;
}

const questions = [
  ['Is beRuang free?', 'Yes. Create a free account with Google or email to save your work. You can try the demo above without signing in.'],
  ['Who can see my spaces?', 'Your spaces are private to your account. Sign in on another device to pick up right where you left off.'],
  ['Can I use it on my phone?', 'Yes. Open beRuang in your mobile browser or add it to your home screen. Pinch to zoom on the canvas and switch views from the bottom bar.'],
  ['Can I take my work with me?', 'You can export your workspace as a JSON backup and restore it in beRuang whenever you need it.'],
];

function Question({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <div className="landing-question">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {question}<Plus size={24} aria-hidden="true" />
        </button>
      </h3>
      <div id={id} className="landing-answer" aria-hidden={!open}>
        <p>{answer}</p>
      </div>
    </div>
  );
}

function LandingNav({ onOpenAuth, hasPricing, authenticated }: LandingPageProps & { hasPricing: boolean }) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [section, setSection] = React.useState('');
  const menuButton = React.useRef<HTMLButtonElement>(null);
  const header = React.useRef<HTMLElement>(null);

  React.useLayoutEffect(() => {
    const faq = document.getElementById('faq')!;
    const sync = () => {
      const line = window.innerHeight * .32;
      const y = window.scrollY;
      if (y < 40) return setSection('');
      const bounds = faq.getBoundingClientRect();
      if (bounds.top <= line) return setSection(bounds.bottom > line ? 'faq' : 'end');
      const pricing = document.getElementById('pricing');
      if (pricing && pricing.getBoundingClientRect().top <= line) return setSection('pricing');
      // Resetting the sample project replaces the demo element.
      if (document.getElementById('workspace')!.getBoundingClientRect().top <= line) return setSection('workspace');
      setSection(y > window.innerHeight * .54 ? 'story' : 'intro');
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  React.useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!header.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [menuOpen]);

  return (
    <header ref={header} className={`landing-nav-wrap${section ? ' is-compact' : ''}`} onKeyDown={(e) => {
      if (menuOpen && e.key === 'Escape') {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    }} onBlur={(e) => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false);
    }}>
      <div className="landing-nav" onClick={(e) => {
        if ((e.target as Element).closest('a')) setMenuOpen(false);
      }}>
        <a href="#top" aria-label="beRuang home"><BrandMark /></a>
        <nav className={menuOpen ? 'is-open' : ''} id="landing-links" aria-label="Primary">
          <a href="#story" aria-current={section === 'story' ? 'location' : undefined}>How it works</a>
          <a href="#workspace" aria-current={section === 'workspace' ? 'location' : undefined}>Live demo</a>
          {hasPricing && <a href="#pricing" aria-current={section === 'pricing' ? 'location' : undefined}>Pricing</a>}
          <a href="#faq" aria-current={section === 'faq' ? 'location' : undefined}>FAQ</a>
        </nav>
        <div className="landing-nav__actions">
          {authenticated ? (
            <button type="button" className="landing-button landing-button--dark" onClick={() => onOpenAuth('signin')}>
              Open app <ArrowRight size={17} />
            </button>
          ) : (
            <>
              <button type="button" className="landing-login" onClick={() => onOpenAuth('signin')}>Sign in</button>
              <button type="button" className="landing-button landing-button--dark" onClick={() => onOpenAuth('signup')}>
                Start free <ArrowRight size={17} />
              </button>
            </>
          )}
          <button ref={menuButton} type="button" className="landing-menu" aria-label="Navigation menu"
            aria-controls="landing-links" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}

/**
 * Lands on the part in the address, like `#pricing`. The prices and the demo arrive after the page, so it keeps to that
 * part while the page still grows, until someone moves by themselves.
 */
function useLandOnHash() {
  React.useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id || id === 'top') return;
    const land = () => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    const watch = new ResizeObserver(land);
    const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => { watch.disconnect(); window.clearTimeout(timer); moves.forEach((m) => window.removeEventListener(m, stop)); };
    const timer = window.setTimeout(stop, 10_000);
    moves.forEach((m) => window.addEventListener(m, stop, { passive: true }));
    watch.observe(document.querySelector('.landing-page')!);
    land();
    return stop;
  }, []);
}

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenAuth, authenticated }) => {
  usePaperTheme();
  const [project, setProject] = React.useState(0);
  const plans = usePublicPlans();
  const start = () => onOpenAuth('signup');
  useLandOnHash();

  return (
    <div className="landing-page" id="top">
      <a href="#workspace" className="landing-skip-link">Skip to live demo</a>
      <LandingNav onOpenAuth={onOpenAuth} hasPricing={plans.length > 0} authenticated={authenticated} />
      <main>
        <LocalWorkspaceProvider key={project} initialState={createLandingDemoWorkspace} persist={false}>
          <ScrollFeatureStory onStart={start} label={authenticated ? 'Open app' : undefined} />
          <section id="workspace" className="landing-demo">
            <div className="landing-container">
              <h2 className="landing-title">Take it for a spin.</h2>
              <p>Keep playing with your postcard project. Your edits stay here until you reset or leave.</p>
              <React.Suspense fallback={<div className="live-demo-stage" role="status">Opening demo…</div>}>
                <LiveProductDemo onStartFree={start} onReset={() => setProject(n => n + 1)} />
              </React.Suspense>
            </div>
          </section>
        </LocalWorkspaceProvider>
        {plans.length > 0 && <LandingPricing plans={plans} onStart={start} />}
        <section id="faq" className="landing-faq landing-container">
          <h2 className="landing-title">A few <br />questions<span>?</span></h2>
          <div>
            {questions.map(([question, answer]) => (
              <Question key={question} question={question} answer={answer} />
            ))}
          </div>
        </section>
        <section className="landing-close">
          <img src="/landing/artist.webp" width="136" height="136" alt="" />
          <h2 className="landing-title">What will you make?</h2>
          <button type="button" className="landing-button" onClick={start}>
            {authenticated ? 'Open app' : 'Start for free'} <ArrowRight size={21} />
          </button>
        </section>
      </main>
      <footer className="landing-footer">
        <a href="#top" aria-label="beRuang home"><BrandMark /></a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/terms">Terms of Service</a>
        <a href="#top">Back to top <ArrowUp size={17} /></a>
      </footer>
    </div>
  );
};

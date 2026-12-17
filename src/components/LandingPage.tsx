import React, { useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { ScrollFeatureStory } from './ScrollFeatureStory';
import { LiveProductDemo } from './LiveProductDemo';

interface LandingPageProps {
  onOpenAuth: (mode: 'signin' | 'signup') => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenAuth }) => {
  const heroStageRef = useRef<HTMLDivElement | null>(null);

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (e.pointerType !== 'mouse' || !heroStageRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const rx = -ny * 7.5;
    const ry = nx * 9.5;
    heroStageRef.current.style.transform = `perspective(1200px) rotateX(${rx.toFixed(
      2
    )}deg) rotateY(${ry.toFixed(2)}deg) scale(1.01)`;
  };

  const handleHeroPointerLeave = () => {
    if (!heroStageRef.current) return;
    heroStageRef.current.style.transform =
      'perspective(1200px) rotateX(0deg) rotateY(0deg) scale(1)';
  };

  return (
    <div className="landing-page">
      <a href="#top" className="landing-skip-link">
        Skip to content
      </a>

      {/* Sticky Top Bar */}
      <header className="landing-nav-wrap">
        <div className="landing-container landing-nav">
          <a href="#top" aria-label="beRuang home" className="landing-nav__brand">
            <BrandMark />
          </a>

          <nav className="landing-nav__links" aria-label="Primary">
            <a href="#story">How it works</a>
            <a href="#workspace">Try live</a>
            <a href="#built">Daily use</a>
          </nav>

          <div className="landing-nav__actions">
            <button
              type="button"
              className="btn btn--secondary landing-nav__btn"
              onClick={() => onOpenAuth('signin')}
            >
              Sign in
            </button>
            <button
              type="button"
              className="btn btn--primary landing-nav__btn"
              onClick={() => onOpenAuth('signup')}
            >
              <span>Start free</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Stage — Bespoke 3D Bear Room Diorama */}
        <section className="landing-hero">
          <div className="landing-container landing-hero__grid">
            <div className="landing-hero__copy">
              <h1 className="landing-hero__title">One bright room for every idea.</h1>
              <p className="landing-hero__lead">
                Pin moodboards, sketch on canvas, write checklist notes, and collect quotes with
                their sources in one connected space.
              </p>
              <div className="landing-hero__actions">
                <button
                  type="button"
                  className="btn btn--primary landing-btn-lg"
                  onClick={() => onOpenAuth('signup')}
                >
                  <span>Start free</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
                <a href="#story" className="btn btn--secondary landing-btn-lg">
                  See it in motion
                </a>
              </div>
              <p className="landing-hero__note">
                Free to use. Private to your account and synced live across phone and laptop.
              </p>
            </div>

            <div
              className="landing-3d-slot"
              onPointerMove={handleHeroPointerMove}
              onPointerLeave={handleHeroPointerLeave}
            >
              <div ref={heroStageRef} className="landing-hero__stage">
                <img
                  src="/landing/hero-3d.jpg"
                  width={1200}
                  height={900}
                  fetchPriority="high"
                  alt="3D studio illustration of the beRuang bear inside a yellow room surrounded by floating moodboard cards, checklist tile, color swatch, and ceramic stylus pen"
                  className="landing-hero__img"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Pinned 5-Chapter Scroll-Choreographed Feature Showcase */}
        <ScrollFeatureStory />

        {/* Real Embedded Interactive Product Sandbox */}
        <section id="workspace" className="landing-section">
          <div className="landing-container">
            <div className="landing-section__head">
              <div>
                <h2 className="landing-section__title">Now try the real beRuang right here.</h2>
                <p className="landing-section__sub">
                  Not a video or mockup — switch spaces, drag wired cards, draw with the Pen,
                  browse the Moodboard, check off tasks, and explore your live Map.
                </p>
              </div>
            </div>

            <LiveProductDemo onStartFree={() => onOpenAuth('signup')} />
          </div>
        </section>

        {/* Built for Daily Use — Semantic Definition List */}
        <section id="built" className="landing-section landing-section--panel landing-section--compact">
          <div className="landing-container">
            <div className="landing-section__head">
              <div>
                <h2 className="landing-section__title">Made to feel light and stay yours.</h2>
              </div>
            </div>

            <dl className="spec-table">
              <div className="spec-row">
                <dt>Private accounts</dt>
                <dd>
                  Sign in with Google or email. Every space, photo, sketch, and note is isolated to
                  your own account on the server.
                </dd>
              </div>
              <div className="spec-row">
                <dt>Installable on mobile</dt>
                <dd>
                  Add beRuang to your iPhone or Android home screen for a thumb-friendly bottom bar
                  and smooth pinch-to-zoom canvas.
                </dd>
              </div>
              <div className="spec-row">
                <dt>Portable backups</dt>
                <dd>
                  Export your entire workspace as a clean JSON file anytime, or restore a backup in
                  one click.
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Closing Marigold CTA Band */}
        <section className="landing-cta-section">
          <div className="landing-container">
            <div className="landing-cta-box">
              <div className="landing-cta-box__copy">
                <h2>Make your space yours.</h2>
                <p>Create your free private beRuang studio in seconds with Google or email.</p>
              </div>
              <div className="landing-cta-box__actions">
                <button
                  type="button"
                  className="btn btn--primary landing-btn-lg"
                  onClick={() => onOpenAuth('signup')}
                >
                  <span>Start free</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn--secondary landing-btn-lg"
                  onClick={() => onOpenAuth('signin')}
                >
                  Sign in
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer Mast */}
      <footer className="landing-footer">
        <div className="landing-container landing-footer__inner">
          <BrandMark />
          <div className="landing-footer__links">
            <button type="button" onClick={() => onOpenAuth('signin')}>
              Sign in
            </button>
            <button type="button" onClick={() => onOpenAuth('signup')}>
              Start free
            </button>
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Service</a>
          </div>
        </div>
      </footer>
    </div>
  );
};

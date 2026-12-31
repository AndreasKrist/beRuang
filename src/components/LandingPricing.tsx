import React from 'react';
import { ArrowRight, Check, Mail, MessageCircle } from 'lucide-react';
import {
  contactLinks,
  DEVELOPER_EMAIL,
  DEVELOPER_WHATSAPP_LABEL,
  formatAmount,
  formatPlanPrice,
  isPaidPlan,
  planExtras,
  planQuotas,
  type PublicPlan,
} from '../utils/planLimits';

const plain = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function PlanCard({ plan, free, currency, onStart }: { plan: PublicPlan; /** The plan without a price, to compare with. */ free: PublicPlan | undefined; currency: string; onStart: () => void }) {
  const paid = isPaidPlan(plan);
  // A plan called Free shouldn't cost "Free" as well.
  const [amount, period] = (paid
    ? formatPlanPrice(plan.priceMonthly, plan.currency, plan.billingPeriod)
    : formatAmount(0, currency)
  ).split(' / ');
  const [spaces, storage, photos] = planQuotas(plan);
  const smaller = paid && free && plan.maxFileSizeKb < free.maxFileSizeKb;
  // What the free plan already has isn't a plus.
  const included = new Set(planExtras(free?.features ?? []).map(plain));
  return (
    <li
      className={`landing-plan${plan.isHighlighted ? ' is-highlighted' : ''}`}
      style={{
        '--tape': `var(--color-${plan.accent})`,
        '--tick': `var(--color-${plan.accent}-ink)`,
      } as React.CSSProperties}
    >
      <h3>{plan.name}</h3>
      {plan.isHighlighted && <span className="landing-plan__badge">Recommended</span>}
      <p className="landing-plan__price">
        {amount}
        {period && <> <small>/ {period}</small></>}
      </p>
      {plan.description && <p className="landing-plan__desc">{plan.description}</p>}
      {paid && free && <p className="landing-plan__plus">Everything in {free.name}, plus:</p>}
      <ul className="landing-plan__features">
        {[spaces, storage, ...(smaller ? [] : [photos]), ...planExtras(plan.features).filter((line) => !paid || !included.has(plain(line)))].map((line) => (
          <li key={line}><Check size={18} aria-hidden="true" />{line}</li>
        ))}
      </ul>
      {/* The one thing that is less than in the free plan is said apart from what is more. */}
      {smaller && <p className="landing-plan__less">{photos} each ({planQuotas(free)[2].replace(/^Photos up to /, '')} in {free.name}).</p>}
      {paid ? (
        <a className="landing-button landing-button--light" href={contactLinks({ planName: plan.name }).whatsapp}
          target="_blank" rel="noopener noreferrer" aria-label={`Ask on WhatsApp about ${plan.name}`}>
          <MessageCircle size={18} /> Ask on WhatsApp
        </a>
      ) : (
        <button type="button" className="landing-button" onClick={onStart}>
          Start free <ArrowRight size={18} />
        </button>
      )}
    </li>
  );
}

/** Everything on the cards comes from the plans switched on in the Admin Console. */
export function LandingPricing({ plans, onStart }: { plans: PublicPlan[]; onStart: () => void }) {
  const anyPaid = plans.some(isPaidPlan);
  const links = contactLinks();
  const free = plans.find((p) => !isPaidPlan(p));
  // A free plan costs nothing in the money of the others.
  const currency = plans.find(isPaidPlan)?.currency ?? free?.currency ?? 'IDR';
  return (
    <section id="pricing" className="landing-pricing">
      <div className="landing-container">
        <h2 className="landing-title">
          Pick your <span>room.
            <svg viewBox="0 0 238 26" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" aria-hidden="true">
              <path d="M4 17C70 5 160 3 234 7M52 22C110 13 160 11 206 13" />
            </svg>
          </span>
        </h2>
        <div className={`landing-plans${plans.length === 1 ? ' is-single' : ''}`}>
          <ul className="landing-plans__list">
            {plans.map((plan) => <PlanCard key={plan.id} plan={plan} free={free} currency={currency} onStart={onStart} />)}
          </ul>
          <div className="landing-note">
            <span className="thumbtack" aria-hidden="true" />
            <div>
              <h3>{anyPaid ? 'No checkout, just say hi!' : 'Need more room?'}</h3>
              <p>
                {anyPaid
                  ? 'Tell me which plan you like. I’m the developer, and I’ll set it up on your account myself.'
                  : 'Just say hi! I’m the developer, and I’ll set up a bigger plan on your account myself.'}
              </p>
            </div>
            <div className="landing-note__links">
              <a className="landing-button landing-button--dark" href={links.whatsapp} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={18} aria-hidden="true" /> WhatsApp {DEVELOPER_WHATSAPP_LABEL}
              </a>
              <a className="landing-note__email" href={links.email}>
                <Mail size={18} aria-hidden="true" />{DEVELOPER_EMAIL}
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

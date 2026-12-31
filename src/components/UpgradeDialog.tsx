import React, { useState } from 'react';
import { Copy, Mail, MessageCircle, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import type { ShowToast } from '../types/workspace';
import { copyText } from '../utils/clipboard';
import {
  contactLinks,
  DEVELOPER_EMAIL,
  formatBytes,
  formatCountCap,
  formatPlanPrice,
  formatStorageCap,
  isPaidPlan,
  planQuotas,
  type UserPlanSummary,
} from '../utils/planLimits';
import { usePublicPlans } from '../utils/usePublicPlans';
import { StudioDialog } from './StudioDialog';

interface UpgradeDialogProps {
  plan: UserPlanSummary;
  accountEmail: string;
  usage: { spaces: number; storageBytes: number };
  spacesFull: boolean;
  onClose: () => void;
  onToast: ShowToast;
}

/** Asking for a bigger plan. There is no checkout: it hands over to WhatsApp or email. */
export function UpgradeDialog({ plan, accountEmail, usage, spacesFull, onClose, onToast }: UpgradeDialogProps) {
  const tr = useT();
  const [lang] = useLanguage();
  const allPlans = usePublicPlans();
  const mine = allPlans.find((p) => p.slug === plan.slug);
  const paidPlans = allPlans.filter((p) => isPaidPlan(p) && p.slug !== plan.slug);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = paidPlans.find((p) => p.id === chosenId)
    ?? paidPlans.find((p) => p.isHighlighted)
    ?? paidPlans[0];
  const planName = plan.slug === 'free' ? tr('sidebar.planFree') : plan.name;
  const links = contactLinks({ planName: chosen?.name, accountEmail, currentPlan: planName }, lang);

  return (
    <StudioDialog
      className="note-sheet upgrade-dialog"
      aria-labelledby="upgrade-title"
      aria-describedby="upgrade-text"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="note-sheet-content">
        <header>
          <h3 id="upgrade-title">{tr('upgrade.title')}</h3>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div id="upgrade-text" className="upgrade-text">
          <p>
            {spacesFull && plan.limits.maxSpaces !== null
              ? tr('upgrade.spacesFull', { max: plan.limits.maxSpaces, plan: planName })
              : tr('upgrade.currentPlan', { plan: planName })}
          </p>
          <p>{tr('upgrade.how')}</p>
        </div>
        <div className="upgrade-plan upgrade-plan--now">
          <span className="upgrade-plan__name">
            <strong>{planName} <span className="upgrade-plan__badge">{tr('upgrade.now')}</span></strong>
            <strong>{mine && isPaidPlan(mine) ? formatPlanPrice(mine.priceMonthly, mine.currency, mine.billingPeriod, lang) : ''}</strong>
          </span>
          <span className="upgrade-plan__quotas">
            {tr('upgrade.used', { spaces: `${usage.spaces}/${formatCountCap(plan.limits.maxSpaces, lang)}`, storage: `${formatBytes(usage.storageBytes)}/${formatStorageCap(plan.limits.maxStorageMb, lang)}` })}
          </span>
        </div>
        {paidPlans.length > 0 && (
          <fieldset className="upgrade-plans" aria-label={tr('upgrade.choosePlan')}>
            {paidPlans.map((p) => (
              <label key={p.id} className="upgrade-plan">
                <input
                  type="radio"
                  name="upgrade-plan"
                  checked={p.id === chosen?.id}
                  onChange={() => setChosenId(p.id)}
                />
                <span className="upgrade-plan__name">
                  <strong>{p.name}</strong>
                  <strong>{formatPlanPrice(p.priceMonthly, p.currency, p.billingPeriod, lang)}</strong>
                </span>
                <span className="upgrade-plan__quotas">{planQuotas(p, lang).slice(0, 2).join(' · ')}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="upgrade-actions">
          <a className="btn btn--primary" href={links.whatsapp} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={16} />
            <span>{tr('upgrade.whatsapp')}</span>
          </a>
          <a className="btn btn--secondary" href={links.email}>
            <Mail size={16} />
            <span>{tr('upgrade.email')}</span>
          </a>
        </div>
        {/* Many desktops have no mail app behind mailto links, so the address can be copied too. */}
        <button
          type="button"
          className="upgrade-address"
          title={tr('upgrade.copy')}
          aria-label={`${tr('upgrade.copy')}: ${DEVELOPER_EMAIL}`}
          onClick={() => void copyText(DEVELOPER_EMAIL, tr('upgrade.copied'), onToast)}
        >
          <span>{DEVELOPER_EMAIL}</span>
          <Copy size={14} aria-hidden="true" />
        </button>
      </div>
    </StudioDialog>
  );
}

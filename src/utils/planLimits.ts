import type { Language } from '../i18n/translations';
import type { AdminPermission } from '../../convex/adminPermissions';
import type { AccentColor } from '../types/workspace';
import { twelveHours } from './clock.ts';

export type UserRole = 'user' | 'admin';
export type BillingPeriod = 'free' | 'month' | 'year' | 'once';

export interface PlanLimits {
  maxSpaces: number | null;
  maxStorageMb: number | null;
  maxFiles: number | null;
  maxFileSizeKb: number;
  maxNotes: number | null;
  maxTodos: number | null;
  maxCanvasItems: number | null;
  maxDrawings: number | null;
  maxCommonplace: number | null;
  maxConnections: number | null;
  maxDesigns?: number | null;
  maxDesignSystems?: number | null;
  maxDesignTokens?: number | null;
  maxLibraryComponents?: number | null;
  maxTemplates?: number | null;
  aiMessagesPerMonth?: number | null;
  aiChangesPerDay?: number | null;
  aiRecapsPerMonth?: number | null;
  recallReviewsPerDay?: number | null;
  recallGenPerDay?: number | null;
  recallGenPerMonth?: number | null;
}

export interface UserPlanSummary {
  id: string | null;
  slug: string;
  name: string;
  accent: AccentColor;
  limits: PlanLimits;
  features: string[];
  addons: string[];
}

export interface UserUsageSummary {
  spacesCount: number;
  filesCount: number;
  fontsCount?: number;
  fontBytes?: number;
  storageBytes: number;
  designsCount?: number;
  designSystemsCount?: number;
}

export interface AdminPlanRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  accent: AccentColor;
  priceMonthly: number;
  currency: string;
  billingPeriod: BillingPeriod;
  maxSpaces: number | null;
  maxStorageMb: number | null;
  maxFiles: number | null;
  maxFileSizeKb: number;
  maxNotes: number | null;
  maxTodos: number | null;
  maxCanvasItems: number | null;
  maxDrawings: number | null;
  maxCommonplace: number | null;
  maxConnections: number | null;
  maxDesigns?: number | null;
  maxDesignSystems?: number | null;
  maxDesignTokens?: number | null;
  maxLibraryComponents?: number | null;
  maxTemplates?: number | null;
  aiMessagesPerMonth?: number | null;
  aiChangesPerDay?: number | null;
  aiRecapsPerMonth?: number | null;
  recallReviewsPerDay?: number | null;
  recallGenPerDay?: number | null;
  recallGenPerMonth?: number | null;
  features: string[];
  addons: string[];
  showOnLanding: boolean;
  isDefault: boolean;
  isHighlighted: boolean;
  sortOrder: number;
  userCount: number;
  createdAt: number;
  updatedAt: number;
}

/** A plan switched on with "Show on landing page" in the Admin Console. */
export type PublicPlan = Pick<
  AdminPlanRow,
  | 'id' | 'slug' | 'name' | 'description' | 'accent' | 'priceMonthly' | 'currency' | 'billingPeriod'
  | 'maxSpaces' | 'maxStorageMb' | 'maxFiles' | 'maxFileSizeKb' | 'features' | 'isHighlighted'
>;

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  avatarUrl: string;
  role: UserRole;
  /** A role made in the console, for people who are not full admins. */
  customRole: { id: string; name: string; accent: AccentColor } | null;
  suspendedAt: number | null;
  /** Can't get in, and is deleted after 7 days, unless they open the link in the email. */
  mustConfirmEmail: boolean;
  lastSignInAt: number | null;
  isPrimaryOwner: boolean;
  isTestAccount?: boolean;
  emailVerified: boolean;
  hasGoogle: boolean;
  hasPassword: boolean;
  planId: string | null;
  effectivePlanId: string | null;
  effectivePlanName: string;
  effectivePlanAccent: AccentColor;
  limits: {
    maxSpaces: number | null;
    maxStorageMb: number | null;
    maxFiles: number | null;
    maxDesigns?: number | null;
  };
  usage: {
    spacesCount: number;
    filesCount: number;
    storageBytes: number;
    notesCount: number;
    todosCount: number;
    canvasItemsCount: number;
    designsCount?: number;
  };
  createdAt: number;
}

export interface AdminRoleRow {
  id: string;
  name: string;
  description: string;
  accent: AccentColor;
  permissions: AdminPermission[];
  userCount: number;
}

export interface AdminOverviewData {
  summary: {
    totalUsers: number;
    adminCount: number;
    suspendedCount: number;
    totalSpaces: number;
    totalFiles: number;
    totalStorageBytes: number;
    totalPlans: number;
    landingPlansCount: number;
  };
  users: AdminUserRow[];
  plans: AdminPlanRow[];
  roles: AdminRoleRow[];
}

export const BUILTIN_ADDONS: { key: string; label: string; hint: string }[] = [
  { key: 'json_backup', label: 'JSON Backup & Restore', hint: 'Export and restore full workspaces' },
  { key: 'hd_uploads', label: 'HD Photo Uploads', hint: 'Higher per-photo upload sizes' },
  { key: 'priority_support', label: 'Priority Support', hint: 'Faster creator assistance' },
  { key: 'early_access', label: 'Early Access', hint: 'Try new studio tools first' },
  { key: 'ai_assist', label: 'AI Studio Assist', hint: 'Future AI add-on entitlement' },
  { key: 'team_spaces', label: 'Shared Spaces', hint: 'Future collaborative spaces add-on' },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2).replace(/\.?0+$/, '')} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

/**
 * Both sides of "before → after" in one unit. Under 1 MB that is KB, and above it MB gets
 * a second decimal, so a small saving never rounds away.
 */
export function formatSavings(before: number, after: number): { before: string; after: string } {
  const MB = 1024 * 1024;
  const format =
    before < MB
      ? (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`
      : before < 10 * MB
        ? (bytes: number) => `${(bytes / MB).toFixed(2)} MB`
        : (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;
  // A big photo made into a small file would read as 0.0 MB.
  return { before: format(before), after: after < MB / 10 ? `${Math.max(1, Math.round(after / 1024))} KB` : format(after) };
}

/** The size of one file as it is stored. */
export function formatFileSize(bytes: number): string {
  return formatSavings(bytes, bytes).before;
}

/** True only when the stored file is the one that was picked, byte for byte. */
export function keptOriginal(file: { sizeBytes: number; originalSizeBytes: number | null }): boolean {
  return file.originalSizeBytes === file.sizeBytes;
}

export function formatStorageCap(mb: number | null, lang: Language = 'en'): string {
  if (mb === null) return lang === 'id' ? 'Tanpa batas' : 'Unlimited';
  if (mb >= 1024 && mb % 1024 === 0) return `${mb / 1024} GB`;
  return `${mb} MB`;
}

export function formatCountCap(value: number | null, lang: Language = 'en'): string {
  return value !== null ? String(value) : lang === 'id' ? 'Tanpa batas' : 'Unlimited';
}

export function formatAmount(price: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'IDR') return `Rp ${Math.round(price).toLocaleString('id-ID')}`;
  const value = price % 1 === 0 ? price : price.toFixed(2);
  if (code === 'USD') return `$${value}`;
  if (code === 'EUR') return `€${value}`;
  return `${code} ${value}`;
}

export function formatPlanPrice(
  price: number,
  currency: string,
  period: BillingPeriod,
  lang: Language = 'en'
): string {
  const id = lang === 'id';
  if (period === 'free' || price === 0) return id ? 'Gratis' : 'Free';
  const formatted = formatAmount(price, currency);
  if (period === 'month') return `${formatted} / ${id ? 'bln' : 'mo'}`;
  if (period === 'year') return `${formatted} / ${id ? 'thn' : 'yr'}`;
  return `${formatted} ${id ? 'sekali bayar' : 'once'}`;
}

/** Localizes the built-in Free tier name ("Free" / "Gratis") consistently across sidebar, Settings, and Bear messages. */
export function formatPlanDisplayName(
  plan: { slug?: string | null; name?: string | null },
  lang: Language = 'en'
): string {
  const slug = (plan.slug ?? '').trim().toLowerCase();
  const name = (plan.name ?? '').trim();
  if (slug === 'free' || (!slug && name.toLowerCase() === 'free')) {
    return lang === 'id' ? 'Gratis' : 'Free';
  }
  return name || (lang === 'id' ? 'Gratis' : 'Free');
}

export function usageRatio(used: number, max: number | null): number {
  if (max === null || max <= 0) return 0;
  return Math.min(1, Math.max(0, used / max));
}

export function slugifyPlanName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function normalizeAddonKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export function isAtOrOverLimit(used: number, max: number | null): boolean {
  return max !== null && used >= max;
}

/** There is no payment gateway: every upgrade starts with a message to the developer. */
export const DEVELOPER_EMAIL = 'andreaskrist2004@gmail.com';
/** International format, as wa.me needs it: 0821-1150-8130 in Indonesia. */
export const DEVELOPER_WHATSAPP = '6282111508130';
export const DEVELOPER_WHATSAPP_LABEL = '+62 821-1150-8130';

export function isPaidPlan(plan: Pick<PublicPlan, 'priceMonthly' | 'billingPeriod'>): boolean {
  return plan.billingPeriod !== 'free' && plan.priceMonthly > 0;
}

/** What a plan includes, read from the limits the server enforces so it can't go stale. */
export function planQuotas(
  plan: Pick<PublicPlan, 'maxSpaces' | 'maxStorageMb' | 'maxFiles' | 'maxFileSizeKb'>,
  lang: Language = 'en'
): string[] {
  const id = lang === 'id';
  const storage =
    plan.maxStorageMb === null
      ? id ? 'Penyimpanan tanpa batas' : 'Unlimited storage'
      : id ? `Penyimpanan ${formatStorageCap(plan.maxStorageMb)}` : `${formatStorageCap(plan.maxStorageMb)} storage`;
  const photos =
    plan.maxFiles === null ? '' : id ? `, hingga ${plan.maxFiles} foto` : `, up to ${plan.maxFiles} photos`;
  const photoSize =
    plan.maxFileSizeKb >= 1024
      ? `${Number((plan.maxFileSizeKb / 1024).toFixed(1))} MB`
      : `${plan.maxFileSizeKb} KB`;
  return [
    plan.maxSpaces === null
      ? id ? 'Ruang tanpa batas' : 'Unlimited spaces'
      : id ? `${plan.maxSpaces} ruang` : `${plan.maxSpaces} ${plan.maxSpaces === 1 ? 'space' : 'spaces'}`,
    storage + photos,
    id ? `Foto hingga ${photoSize}` : `Photos up to ${photoSize}`,
  ];
}

/**
 * The feature lines typed in the Admin Console, minus any that restate a quota
 * ("Up to 5 studio spaces"). `planQuotas` already shows those from the real limits.
 */
export function planExtras(features: string[]): string[] {
  return features.filter(
    (line) => !(/\d|\bunlimited\b/i.test(line) && /\b(spaces?|storage|photos?)\b/i.test(line))
  );
}

/** Links with the message already written, so the developer knows who is asking and for what. */
export function contactLinks(
  details: { planName?: string; accountEmail?: string; currentPlan?: string } = {},
  lang: Language = 'en'
): { whatsapp: string; email: string } {
  const { planName, accountEmail, currentPlan } = details;
  const id = lang === 'id';
  const subject = planName
    ? id ? `beRuang: paket ${planName}` : `beRuang: ${planName} plan`
    : id ? 'beRuang: minta ruang tambahan' : 'beRuang: more room please';
  const lines = [
    planName
      ? id ? `Halo! Aku tertarik dengan paket ${planName} di beRuang.` : `Hi! I’m interested in the ${planName} plan for beRuang.`
      : id ? 'Halo! Aku butuh ruang lebih di beRuang.' : 'Hi! I need more room in beRuang.',
  ];
  if (accountEmail || currentPlan) lines.push('');
  if (accountEmail) lines.push(`${id ? 'Akunku' : 'My account'}: ${accountEmail}`);
  if (currentPlan) lines.push(`${id ? 'Paket sekarang' : 'Current plan'}: ${currentPlan}`);
  return {
    whatsapp: `https://wa.me/${DEVELOPER_WHATSAPP}?text=${encodeURIComponent(lines.join('\n'))}`,
    email: `mailto:${DEVELOPER_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n'))}`,
  };
}

/** Formats a UTC timestamp in the user's own local time zone (e.g. "Jan 1, 07:00" / "1 Jan, 07.00"). */
export function formatResetTime(resetAtMs: number, lang: Language = 'en'): string {
  try {
    return new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-US', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: twelveHours(lang),
    }).format(new Date(resetAtMs));
  } catch {
    return new Date(resetAtMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

/** True for the server's "you've run out of room on this plan" errors, in both languages. */
export function isPlanLimitMessage(message: string): boolean {
  return /plan limit of \d|plan photo space is full|batas paket .+: \d|^Tempat foto paket .+ penuh/.test(message);
}

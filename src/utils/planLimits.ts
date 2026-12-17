import type { AccentColor } from '../types/workspace';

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
  storageBytes: number;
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

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  avatarUrl: string;
  role: UserRole;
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
  };
  usage: {
    spacesCount: number;
    filesCount: number;
    storageBytes: number;
    notesCount: number;
    todosCount: number;
    canvasItemsCount: number;
  };
  createdAt: number;
}

export interface AdminOverviewData {
  summary: {
    totalUsers: number;
    adminCount: number;
    totalSpaces: number;
    totalFiles: number;
    totalStorageBytes: number;
    totalPlans: number;
    landingPlansCount: number;
  };
  users: AdminUserRow[];
  plans: AdminPlanRow[];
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

export function formatStorageCap(mb: number | null): string {
  if (mb === null) return 'Unlimited';
  if (mb >= 1024 && mb % 1024 === 0) return `${mb / 1024} GB`;
  return `${mb} MB`;
}

export function formatCountCap(value: number | null): string {
  return value === null ? 'Unlimited' : String(value);
}

export function formatPlanPrice(price: number, currency: string, period: BillingPeriod): string {
  if (period === 'free' || price === 0) return 'Free';
  const code = (currency || 'USD').toUpperCase();
  const formatted =
    code === 'IDR'
      ? `Rp ${Math.round(price).toLocaleString('id-ID')}`
      : code === 'USD'
        ? `$${price % 1 === 0 ? price : price.toFixed(2)}`
        : code === 'EUR'
          ? `€${price % 1 === 0 ? price : price.toFixed(2)}`
          : `${code} ${price % 1 === 0 ? price : price.toFixed(2)}`;
  if (period === 'month') return `${formatted} / mo`;
  if (period === 'year') return `${formatted} / yr`;
  return `${formatted} once`;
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

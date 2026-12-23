import type { AdminUserRow } from '../../utils/planLimits';

export type UserStatus = 'active' | 'unconfirmed' | 'suspended';

export const statusOf = (u: Pick<AdminUserRow, 'suspendedAt' | 'emailVerified'>): UserStatus =>
  u.suspendedAt ? 'suspended' : u.emailVerified ? 'active' : 'unconfirmed';

export const STATUS_LABEL: Record<UserStatus, string> = { active: 'Active', unconfirmed: 'Unconfirmed', suspended: 'Suspended' };

export const roleNameOf = (u: Pick<AdminUserRow, 'role' | 'customRole' | 'isPrimaryOwner'>): string =>
  u.role === 'admin' ? (u.isPrimaryOwner ? 'Owner' : 'Admin') : u.customRole?.name ?? 'User';

export function formatDate(ts: number): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ts));
}

export function formatMoment(ts: number): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
}

/** "just now", "5 min ago", "3 days ago", then the date. */
export function timeAgo(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return formatDate(ts);
}

import React, { useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import type { AdminPermission } from '../../../convex/adminPermissions';
import type { ShowToast } from '../../types/workspace';
import { formatBytes, formatCountCap, formatStorageCap, usageRatio, type AdminOverviewData, type AdminUserRow } from '../../utils/planLimits';
import { StudioSelect } from '../StudioSelect';
import { AdminUserPanel } from './AdminUserPanel';
import { formatDate, roleNameOf, STATUS_LABEL, statusOf, timeAgo, type UserStatus } from './adminFormat';

const ACCENTS = ['cobalt', 'vermilion', 'marigold', 'mint', 'orchid'] as const;
type Sort = 'newest' | 'recent' | 'name' | 'storage';

export function UserAvatar({ user, large }: { user: Pick<AdminUserRow, 'id' | 'name' | 'email' | 'avatarUrl'>; large?: boolean }) {
  const size = large ? ' is-large' : '';
  if (user.avatarUrl) return <img src={user.avatarUrl} alt="" className={`admin-user-avatar${size}`} referrerPolicy="no-referrer" />;
  const tone = ACCENTS[[...user.id].reduce((n, c) => n + c.charCodeAt(0), 0) % ACCENTS.length];
  return (
    <span className={`admin-user-initial tone-${tone}${size}`} aria-hidden="true">
      {(user.name[0] || user.email[0] || 'U').toUpperCase()}
    </span>
  );
}

export function RoleChip({ user }: { user: AdminUserRow }) {
  const tone = user.role === 'admin' ? 'marigold' : user.customRole?.accent;
  return <span className={`admin-tag ${tone ? `tone-${tone}` : ''}`}>{roleNameOf(user)}</span>;
}

export function StatusChip({ user }: { user: AdminUserRow }) {
  const status = statusOf(user);
  return <span className={`admin-status is-${status}`}>{STATUS_LABEL[status]}</span>;
}

interface Props {
  sessionToken: string;
  overview: AdminOverviewData;
  permissions: AdminPermission[];
  isFullAdmin: boolean;
  currentUserId?: string;
  onToast: ShowToast;
}

export function AdminUsers({ overview, currentUserId, ...rest }: Props) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | UserStatus>('all');
  const [role, setRole] = useState('all');
  const [plan, setPlan] = useState('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [openId, setOpenId] = useState<string | null>(null);

  const { users, plans, roles, summary } = overview;
  const counts = useMemo(() => {
    const n = { all: users.length, active: 0, unconfirmed: 0, suspended: 0 };
    for (const u of users) n[statusOf(u)] += 1;
    return n;
  }, [users]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = users.filter((u) =>
      (status === 'all' || statusOf(u) === status) &&
      (role === 'all' || (role === 'admin' ? u.role === 'admin' : role === 'user' ? u.role !== 'admin' && !u.customRole : u.customRole?.id === role)) &&
      (plan === 'all' || u.effectivePlanId === plan) &&
      (!q || [u.name, u.email, u.effectivePlanName, roleNameOf(u)].some((s) => s.toLowerCase().includes(q)))
    );
    const by: Record<Sort, (a: AdminUserRow, b: AdminUserRow) => number> = {
      newest: (a, b) => b.createdAt - a.createdAt,
      recent: (a, b) => (b.lastSignInAt ?? 0) - (a.lastSignInAt ?? 0),
      name: (a, b) => a.name.localeCompare(b.name),
      storage: (a, b) => b.usage.storageBytes - a.usage.storageBytes,
    };
    return list.sort(by[sort]);
  }, [users, search, status, role, plan, sort]);

  const week = Date.now() - 7 * 86_400_000;
  const fresh = users.filter((u) => u.createdAt > week).length;
  const staff = users.filter((u) => u.customRole).length;
  const filtered = Boolean(search.trim()) || status !== 'all' || role !== 'all' || plan !== 'all';
  const open = users.find((u) => u.id === openId) ?? null;

  return (
    <section className="admin-panel" aria-label="All users">
      <dl className="admin-strip">
        <div><dt>Accounts</dt><dd>{summary.totalUsers}</dd><small>{fresh ? `${fresh} new this week` : 'None new this week'}</small></div>
        <div>
          <dt>Team</dt><dd>{summary.adminCount + staff}</dd>
          <small>{summary.adminCount} {summary.adminCount === 1 ? 'admin' : 'admins'}{staff ? `, ${staff} with a role` : ''}</small>
        </div>
        <div><dt>Spaces</dt><dd>{summary.totalSpaces}</dd><small>Across all accounts</small></div>
        <div><dt>Storage</dt><dd>{formatBytes(summary.totalStorageBytes)}</dd><small>{summary.totalFiles} {summary.totalFiles === 1 ? 'photo' : 'photos'}</small></div>
      </dl>

      <div className="admin-toolbar">
        <div className="admin-search">
          <Search size={15} aria-hidden />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, plan or role" aria-label="Search users" />
        </div>
        <div className="admin-filters">
          <StudioSelect className="admin-select" aria-label="Filter by role" value={role} onChange={setRole}
            options={[
              { value: 'all', label: 'All roles' },
              { value: 'admin', label: 'Admins' },
              ...roles.map((r) => ({ value: r.id, label: r.name })),
              { value: 'user', label: 'Users' },
            ]} />
          {plans.length > 0 && (
            <StudioSelect className="admin-select" aria-label="Filter by plan" value={plan} onChange={setPlan}
              options={[{ value: 'all', label: 'All plans' }, ...plans.map((p) => ({ value: p.id, label: `${p.name} (${p.userCount})` }))]} />
          )}
          <StudioSelect className="admin-select" aria-label="Sort by" value={sort} onChange={(v) => setSort(v as Sort)}
            options={[
              { value: 'newest', label: 'Newest first' },
              { value: 'recent', label: 'Last sign-in' },
              { value: 'name', label: 'Name' },
              { value: 'storage', label: 'Most storage' },
            ]} />
        </div>
        <div className="filter-tabs admin-status-tabs" role="group" aria-label="Filter by status">
          {(['all', 'active', 'unconfirmed', 'suspended'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={status === s} className={`filter-tab ${status === s ? 'is-active' : ''}`} onClick={() => setStatus(s)}>
              {s === 'all' ? 'Everyone' : STATUS_LABEL[s]} <span>{counts[s]}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="admin-empty">
          <p>{filtered ? 'Nobody matches these filters.' : 'No accounts yet.'}</p>
          {filtered && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setSearch(''); setStatus('all'); setRole('all'); setPlan('all'); }}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-users-table">
            <thead>
              <tr><th>Account</th><th>Status</th><th>Role</th><th>Plan</th><th>Usage</th><th>Last sign-in</th><th><span className="sr-only">Open</span></th></tr>
            </thead>
            <tbody>
              {shown.map((u) => {
                const pct = usageRatio(u.usage.storageBytes / 1_048_576, u.limits.maxStorageMb);
                return (
                  <tr key={u.id} onClick={() => setOpenId(u.id)} className={u.suspendedAt ? 'is-suspended' : undefined}>
                    <td>
                      <div className="admin-user-cell">
                        <UserAvatar user={u} />
                        <div className="admin-user-meta">
                          <div className="admin-user-name-row">
                            <button type="button" className="admin-user-open" onClick={(e) => { e.stopPropagation(); setOpenId(u.id); }}>{u.name}</button>
                            {currentUserId === u.id && <span className="admin-chip">You</span>}
                            {u.isTestAccount && <span className="admin-chip admin-chip--test" title="Limits stay tight on every plan">Test</span>}
                          </div>
                          <span className="admin-user-email">{u.email}</span>
                        </div>
                      </div>
                    </td>
                    <td data-label="Status"><StatusChip user={u} /></td>
                    <td data-label="Role"><RoleChip user={u} /></td>
                    <td data-label="Plan">
                      <span className="admin-plan-name"><i className={`tone-dot-${u.effectivePlanAccent}`} aria-hidden />{u.effectivePlanName}</span>
                    </td>
                    <td data-label="Usage">
                      <div className="admin-meter">
                        <span className="admin-meter__row"><strong>{formatBytes(u.usage.storageBytes)}</strong><span>of {formatStorageCap(u.limits.maxStorageMb)}</span></span>
                        <span className="admin-meter__track" aria-hidden="true">
                          <span className={`admin-meter__fill ${pct >= 0.9 ? 'is-high' : ''}`} style={{ width: `${Math.round(pct * 100)}%` }} />
                        </span>
                        <span className="admin-meter__sub">{u.usage.spacesCount} of {formatCountCap(u.limits.maxSpaces)} spaces</span>
                      </div>
                    </td>
                    <td data-label="Last sign-in">
                      <span className="admin-when" title={u.lastSignInAt ? new Date(u.lastSignInAt).toLocaleString() : undefined}>
                        {u.lastSignInAt ? timeAgo(u.lastSignInAt) : 'Not known'}
                        <small>Joined {formatDate(u.createdAt)}</small>
                      </span>
                    </td>
                    <td className="admin-users-table__go"><ChevronRight size={18} aria-hidden /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <AdminUserPanel key={open.id} {...rest} user={open} plans={plans} roles={roles} isSelf={currentUserId === open.id} onClose={() => setOpenId(null)} />
      )}
    </section>
  );
}

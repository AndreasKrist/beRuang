import React, { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { Copy, KeyRound, LockOpen, LogOut, MailCheck, X } from 'lucide-react';
import type { AdminPermission } from '../../../convex/adminPermissions';
import type { ShowToast } from '../../types/workspace';
import { friendlyError } from '../../utils/friendlyError';
import { formatBytes, formatCountCap, formatStorageCap, type AdminPlanRow, type AdminRoleRow, type AdminUserRow } from '../../utils/planLimits';
import { ConfirmDialog } from '../ConfirmDialog';
import { StudioDialog } from '../StudioDialog';
import { StudioSelect } from '../StudioSelect';
import { RoleChip, StatusChip, UserAvatar } from './AdminUsers';
import { formatDate, formatMoment, timeAgo } from './adminFormat';

const qDetail = makeFunctionReference<'query'>('adminUsers:getUserDetail');
const mAccess = makeFunctionReference<'mutation'>('admin:updateUserAccess');
const mUpdate = makeFunctionReference<'mutation'>('adminUsers:updateUser');
const mConfirmEmail = makeFunctionReference<'mutation'>('adminUsers:confirmEmail');
const mPasswordLink = makeFunctionReference<'mutation'>('adminUsers:sendPasswordLink');
const mSignOut = makeFunctionReference<'mutation'>('adminUsers:signOutUser');
const mUnlock = makeFunctionReference<'mutation'>('adminUsers:unlockSignIn');
const mSuspend = makeFunctionReference<'mutation'>('adminUsers:setSuspended');
const mDelete = makeFunctionReference<'mutation'>('adminUsers:deleteUser');

interface Detail {
  language: 'en' | 'id' | null;
  note: string;
  devices: number;
  sharedWithThem: number;
  lockedUntil: number | null;
  suspendedReason: string;
  canManage: boolean;
  keptBecause: string | null;
  emailAvailable: boolean;
  activity: { id: string; summary: string; actorEmail: string; createdAt: number }[];
}

interface Props {
  sessionToken: string;
  user: AdminUserRow;
  plans: AdminPlanRow[];
  roles: AdminRoleRow[];
  permissions: AdminPermission[];
  isFullAdmin: boolean;
  isSelf: boolean;
  onClose: () => void;
  onToast: ShowToast;
}

type Ask = 'email' | 'confirm-email' | 'suspend' | 'delete' | 'sign-out' | { role: string };

export function AdminUserPanel({ sessionToken, user, plans, roles, permissions, isFullAdmin, isSelf, onClose, onToast }: Props) {
  const target = { sessionToken, targetUserId: user.id };
  const detail = useQuery(qDetail, target) as Detail | null | undefined;
  const access = useMutation(mAccess);
  const update = useMutation(mUpdate);
  const confirmEmail = useMutation(mConfirmEmail);
  const passwordLink = useMutation(mPasswordLink);
  const signOut = useMutation(mSignOut);
  const unlock = useMutation(mUnlock);
  const suspend = useMutation(mSuspend);
  const remove = useMutation(mDelete);

  // Start at the name, not on the first button.
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);

  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [typed, setTyped] = useState('');
  // Only what was changed here, so a change made elsewhere meanwhile still shows.
  const [draft, setDraft] = useState<{ name?: string; email?: string; language?: 'en' | 'id'; note?: string }>({});

  const can = (p: AdminPermission) => permissions.includes(p) && Boolean(detail?.canManage);
  const name = draft.name ?? user.name;
  const email = draft.email ?? user.email;
  const note = draft.note ?? detail?.note ?? '';
  const language = draft.language ?? detail?.language ?? 'en';
  const emailChanged = email.trim().toLowerCase() !== user.email;
  const dirty = name.trim() !== user.name || emailChanged || note.trim() !== (detail?.note ?? '') || (draft.language !== undefined && draft.language !== detail?.language);

  /** Runs one change, says what happened, and closes the question that led to it. */
  const act = async (work: () => Promise<unknown>, done: string, after?: () => void) => {
    setBusy(true);
    try {
      await work();
      onToast(done);
      after?.();
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
      setAsk(null);
      setTyped('');
    }
  };

  const save = () => act(() => update({
    ...target,
    name,
    note,
    ...(draft.language ? { language: draft.language } : {}),
    ...(emailChanged ? { email } : {}),
  }), `Saved ${name.trim() || user.name}.`, () => setDraft({}));

  const setRole = (value: string) => act(
    () => access({ ...target, ...(value === 'admin' ? { role: 'admin' } : value === 'user' ? { role: 'user' } : { role: 'user', customRoleId: value }) }),
    value === 'user' ? `${user.name} is a regular user now.` : `${user.name} is now ${value === 'admin' ? 'an admin' : `“${roles.find((r) => r.id === value)?.name}”`}.`
  );

  const close = () => { if (!busy) onClose(); };
  const roleValue = user.role === 'admin' ? 'admin' : user.customRole?.id ?? 'user';
  const defaultPlan = plans.find((p) => p.isDefault)?.name ?? 'Free';
  const editable = can('users.edit');
  const emailEditable = editable && isFullAdmin && user.role !== 'admin' && !user.customRole && !user.isTestAccount;
  const askedRole = ask && typeof ask === 'object' ? ask.role : null;
  const newRole = roles.find((r) => r.id === askedRole);
  const u = user.usage;

  return (
    <StudioDialog className="admin-drawer" aria-label={`Account of ${user.name}`} onCancel={close}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="admin-drawer__body">
        <header className="admin-drawer__head">
          <UserAvatar user={user} large />
          <div>
            <h2 ref={heading} tabIndex={-1}>{user.name}</h2>
            <button type="button" className="admin-drawer__email" title="Copy email"
              onClick={() => { void navigator.clipboard.writeText(user.email).then(() => onToast('Email copied.'), () => onToast('Could not copy.')); }}>
              <span>{user.email}</span><Copy size={13} aria-hidden />
            </button>
            <div className="admin-drawer__chips"><StatusChip user={user} /><RoleChip user={user} /></div>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}><X size={20} /></button>
        </header>

        <div className="admin-drawer__scroll">
          {user.suspendedAt && (
            <p className="admin-callout is-danger">
              Suspended {timeAgo(user.suspendedAt)}{detail?.suspendedReason ? `: ${detail.suspendedReason}` : '.'}
            </p>
          )}
          {!user.suspendedAt && user.mustConfirmEmail && (
            <p className="admin-callout">Hasn’t opened the link in the email yet, so can’t get in. Removed by itself 7 days after signing up.</p>
          )}
          {detail && !detail.canManage && (
            <p className="admin-callout">{user.isPrimaryOwner ? 'Only the owner can change this account.' : 'Only a full admin can change this account.'}</p>
          )}

          <dl className="admin-facts">
            <div><dt>Joined</dt><dd>{formatDate(user.createdAt)}</dd></div>
            <div><dt>Last sign-in</dt><dd title={user.lastSignInAt ? formatMoment(user.lastSignInAt) : undefined}>{user.lastSignInAt ? timeAgo(user.lastSignInAt) : 'Not known'}</dd></div>
            <div><dt>Signs in with</dt><dd>{[user.hasGoogle && 'Google', user.hasPassword && 'Password'].filter(Boolean).join(' and ') || 'Nothing linked'}</dd></div>
            <div><dt>Signed-in devices</dt><dd>{detail ? detail.devices : '…'}</dd></div>
            <div><dt>Spaces</dt><dd>{u.spacesCount} of {formatCountCap(user.limits.maxSpaces)}</dd></div>
            <div><dt>Shared with them</dt><dd>{detail ? detail.sharedWithThem : '…'}</dd></div>
            <div><dt>Storage</dt><dd>{formatBytes(u.storageBytes)} of {formatStorageCap(user.limits.maxStorageMb)}</dd></div>
            <div><dt>Photos</dt><dd>{u.filesCount} of {formatCountCap(user.limits.maxFiles)}</dd></div>
            <div><dt>Designs</dt><dd>{u.designsCount ?? 0} of {formatCountCap(user.limits.maxDesigns ?? null)}</dd></div>
            <div><dt>Notes, tasks, cards</dt><dd>{u.notesCount}, {u.todosCount}, {u.canvasItemsCount}</dd></div>
          </dl>

          <section className="admin-drawer__section">
            <h3>Access</h3>
            <div className="admin-field">
              <span>Plan</span>
              <StudioSelect className="field-select" aria-label="Plan" value={user.planId ?? 'default'} disabled={busy || !can('users.plan') || !plans.length}
                onChange={(v) => { if (v !== (user.planId ?? 'default')) void act(() => access({ ...target, planId: v === 'default' ? null : v }), `${user.name} is on ${v === 'default' ? 'the default plan' : plans.find((p) => p.id === v)?.name} now.`); }}
                options={[
                  { value: 'default', label: `Default (${defaultPlan})` },
                  ...plans.map((p) => ({ value: p.id, label: `${p.name} (${formatCountCap(p.maxSpaces)} spaces, ${formatStorageCap(p.maxStorageMb)})` })),
                ]} />
            </div>
            <div className="admin-field">
              <span>Role</span>
              <StudioSelect className="field-select" aria-label="Role" value={roleValue}
                disabled={busy || !isFullAdmin || user.isPrimaryOwner || Boolean(user.isTestAccount) || Boolean(user.suspendedAt)}
                onChange={(v) => { if (v !== roleValue) setAsk({ role: v }); }}
                options={[{ value: 'user', label: 'User' }, ...roles.map((r) => ({ value: r.id, label: r.name })), { value: 'admin', label: 'Admin' }]} />
              {user.isPrimaryOwner ? <small>The owner always stays an admin.</small>
                : user.isTestAccount ? <small>Test accounts can’t have a role.</small>
                : !isFullAdmin ? <small>Only full admins give out roles.</small> : null}
            </div>
          </section>

          {permissions.includes('users.edit') && (
            <form className="admin-drawer__section" onSubmit={(e) => { e.preventDefault(); if (emailChanged) setAsk('email'); else void save(); }}>
              <h3>Profile</h3>
              <label className="admin-field"><span>Name</span>
                <input className="field-input" value={name} maxLength={80} disabled={!editable || busy} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label className="admin-field"><span>Email</span>
                <input className="field-input" type="email" value={email} maxLength={254} disabled={!emailEditable || busy} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
                {editable && !emailEditable && <small>{!isFullAdmin ? 'Only full admins can change an email.' : user.isTestAccount ? 'Test accounts keep their email.' : 'Take their role away to change this.'}</small>}
              </label>
              <div className="admin-field"><span>Language</span>
                <StudioSelect className="field-select" aria-label="Language" value={language} disabled={!editable || busy}
                  onChange={(v) => setDraft({ ...draft, language: v as 'en' | 'id' })}
                  options={[{ value: 'en', label: 'English' }, { value: 'id', label: 'Bahasa Indonesia' }]} />
              </div>
              <label className="admin-field"><span>Internal note</span>
                <textarea className="field-input" rows={3} maxLength={1000} value={note} disabled={!editable || busy || !detail}
                  placeholder="For example, paid by transfer until June" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
                <small>Only seen in this console.</small>
              </label>
              <div className="admin-drawer__actions">
                {dirty && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setDraft({})}>Undo changes</button>}
                <button type="submit" className="btn btn--primary" disabled={!editable || busy || !dirty || !name.trim()}>Save profile</button>
              </div>
            </form>
          )}

          {(can('users.support') || (isFullAdmin && detail?.canManage && !user.emailVerified)) && (
            <section className="admin-drawer__section">
              <h3>Sign-in help</h3>
              <div className="admin-help">
                {can('users.support') && detail?.lockedUntil && (
                  <button type="button" disabled={busy} onClick={() => void act(() => unlock(target), 'They can try again now.')}>
                    <LockOpen size={17} aria-hidden /><span><strong>Lift the lockout</strong><small>Too many wrong passwords. Ends by itself {formatMoment(detail.lockedUntil)}.</small></span>
                  </button>
                )}
                {isFullAdmin && detail?.canManage && !user.emailVerified && (
                  <button type="button" disabled={busy} onClick={() => setAsk('confirm-email')}>
                    <MailCheck size={17} aria-hidden /><span><strong>Confirm the email by hand</strong><small>When you know the address is theirs.</small></span>
                  </button>
                )}
                {can('users.support') && !user.isTestAccount && !user.suspendedAt && (
                  <button type="button" disabled={busy || !detail?.emailAvailable} onClick={() => void act(() => passwordLink(target), `Sent a password link to ${user.email}.`)}>
                    <KeyRound size={17} aria-hidden /><span><strong>Email a password link</strong><small>{detail?.emailAvailable ? 'They choose a new password themselves. Works for 1 hour.' : 'Sending email isn’t set up on the server yet.'}</small></span>
                  </button>
                )}
                {can('users.support') && (
                  <button type="button" disabled={busy || !detail?.devices} onClick={() => setAsk('sign-out')}>
                    <LogOut size={17} aria-hidden /><span><strong>Sign out everywhere</strong><small>{detail?.devices ? 'Ends every open session.' : 'Not signed in on any device.'}</small></span>
                  </button>
                )}
              </div>
            </section>
          )}

          {detail && detail.activity.length > 0 && (
            <section className="admin-drawer__section">
              <h3>Changes to this account</h3>
              <ul className="admin-log">
                {detail.activity.map((a) => <li key={a.id}><span>{a.summary}</span><small title={formatMoment(a.createdAt)}>{a.actorEmail}, {timeAgo(a.createdAt)}</small></li>)}
              </ul>
            </section>
          )}

          {(can('users.suspend') || can('users.delete')) && (
            <section className="admin-drawer__section admin-danger">
              <h3>Close the account</h3>
              {detail?.keptBecause && !user.suspendedAt ? <p>{detail.keptBecause}</p> : (
                <>
                  {can('users.suspend') && (user.suspendedAt ? (
                    <div><p><strong>Let them back in</strong>Everything is still there. They sign in again themselves.</p>
                      <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void act(() => suspend({ ...target, suspended: false }), `${user.name} can sign in again.`)}>Restore</button></div>
                  ) : (
                    <div><p><strong>Suspend</strong>Can’t sign in, and public design links stop. Nothing is deleted.</p>
                      <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => setAsk('suspend')}>Suspend</button></div>
                  ))}
                  {can('users.delete') && (
                    <div><p><strong>Delete</strong>Removes the account and everything in it. Can’t be undone.</p>
                      <button type="button" className="btn btn--secondary btn--danger" disabled={busy} onClick={() => setAsk('delete')}>Delete</button></div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>

      {askedRole && (
        <ConfirmDialog title={askedRole === 'user' ? `Take ${user.name}’s role away?` : `Make ${user.name} ${askedRole === 'admin' ? 'a full admin' : `“${newRole?.name}”`}?`}
          action={askedRole === 'user' ? 'Take away' : 'Give role'} disabled={busy} onConfirm={() => void setRole(askedRole)} onClose={() => setAsk(null)}>
          {askedRole === 'admin' ? 'Full admins can do everything here, including giving out roles and deleting accounts.'
            : askedRole === 'user' ? `${user.email} won’t be able to open the Admin Console any more.`
            : newRole?.description || 'They can open the Admin Console and do only what this role allows.'}
          {isSelf && ' This is your own account.'}
        </ConfirmDialog>
      )}
      {ask === 'email' && (
        <ConfirmDialog title="Change the email address?" action="Change email" disabled={busy} onConfirm={() => void save()} onClose={() => setAsk(null)}>
          From {user.email} to {email.trim().toLowerCase()}. They’re signed out everywhere, Google is unlinked, and the new address gets a link to confirm it. Whoever reads that inbox can get into the account.
        </ConfirmDialog>
      )}
      {ask === 'confirm-email' && (
        <ConfirmDialog title="Confirm this email by hand?" action="Confirm email" disabled={busy} onConfirm={() => void act(() => confirmEmail(target), 'Email confirmed.')} onClose={() => setAsk(null)}>
          Only do this if you’re sure {user.email} belongs to {user.name}. Nothing is checked.
        </ConfirmDialog>
      )}
      {ask === 'sign-out' && (
        <ConfirmDialog title={isSelf ? 'Sign yourself out everywhere?' : `Sign ${user.name} out everywhere?`} action="Sign out" disabled={busy} onConfirm={() => void act(() => signOut(target), 'Signed out on every device.')} onClose={() => setAsk(null)}>
          {isSelf ? 'This includes the device you’re using now.' : 'Changes that haven’t been saved on those devices yet are lost.'}
        </ConfirmDialog>
      )}
      {ask === 'suspend' && (
        <ConfirmDialog title={`Suspend ${user.name}?`} action="Suspend" danger disabled={busy} onConfirm={() => void act(() => suspend({ ...target, suspended: true, reason: typed }), `${user.name} is suspended.`)} onClose={() => { setAsk(null); setTyped(''); }}
          extra={<label className="admin-field"><span>Reason (optional, only seen here)</span><input className="field-input" value={typed} maxLength={300} onChange={(e) => setTyped(e.target.value)} /></label>}>
          They’re signed out now and can’t get back in until you restore the account. Their data stays.
        </ConfirmDialog>
      )}
      {ask === 'delete' && (
        <ConfirmDialog title={`Delete ${user.name}’s account?`} action="Delete for good" danger disabled={busy || typed.trim().toLowerCase() !== user.email}
          onConfirm={() => void act(() => remove({ ...target, typedEmail: typed }), `Deleted ${user.name}’s account.`, onClose)} onClose={() => { setAsk(null); setTyped(''); }}
          extra={<label className="admin-field"><span>Type {user.email} to confirm</span><input className="field-input" value={typed} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setTyped(e.target.value)} /></label>}>
          {u.spacesCount} {u.spacesCount === 1 ? 'space' : 'spaces'}, {u.designsCount ?? 0} {u.designsCount === 1 ? 'design' : 'designs'} and {u.filesCount} {u.filesCount === 1 ? 'photo' : 'photos'} go with it, also for people they share spaces with. This can’t be undone.
        </ConfirmDialog>
      )}
    </StudioDialog>
  );
}

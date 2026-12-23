import React, { useState } from 'react';
import { useMutation } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { Check, Pencil, Plus, Shield, Trash2, X } from 'lucide-react';
import { cleanPermissions, PERMISSION_GROUPS, type AdminPermission } from '../../../convex/adminPermissions';
import type { AccentColor, ShowToast } from '../../types/workspace';
import { friendlyError } from '../../utils/friendlyError';
import type { AdminOverviewData, AdminRoleRow } from '../../utils/planLimits';
import { ConfirmDialog } from '../ConfirmDialog';
import { StudioDialog } from '../StudioDialog';

const mUpsertRole = makeFunctionReference<'mutation'>('adminRoles:upsertRole');
const mDeleteRole = makeFunctionReference<'mutation'>('adminRoles:deleteRole');

const ACCENTS: AccentColor[] = ['cobalt', 'vermilion', 'marigold', 'mint', 'orchid'];
type Draft = { id?: string; name: string; description: string; accent: AccentColor; permissions: AdminPermission[] };

const IDEAS: Omit<Draft, 'id'>[] = [
  { name: 'Support', description: 'Helps people get back into their account.', accent: 'mint', permissions: ['users.view', 'users.edit', 'users.support'] },
  { name: 'Moderator', description: 'Keeps spam and misuse out.', accent: 'vermilion', permissions: ['users.view', 'users.suspend', 'activity.view'] },
  { name: 'Billing', description: 'Moves people between plans and looks after prices.', accent: 'cobalt', permissions: ['users.view', 'users.plan', 'plans.manage'] },
];

export function AdminRoles({ sessionToken, overview, onToast }: { sessionToken: string; overview: AdminOverviewData; onToast: ShowToast }) {
  const upsert = useMutation(mUpsertRole);
  const remove = useMutation(mDeleteRole);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<AdminRoleRow | null>(null);
  const { roles, summary } = overview;

  const open = (next: Draft) => { setError(''); setDraft(next); };
  const toggle = (p: AdminPermission) => {
    if (!draft) return;
    const on = draft.permissions.includes(p);
    // "See accounts" can't go while something that needs it is on: the clean-up puts it back.
    setDraft({ ...draft, permissions: cleanPermissions(on ? draft.permissions.filter((x) => x !== p) : [...draft.permissions, p]) });
  };
  const needed = (p: AdminPermission) =>
    Boolean(draft && draft.permissions.includes(p) && cleanPermissions(draft.permissions.filter((x) => x !== p)).includes(p));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      const { id, ...fields } = draft;
      await upsert({ sessionToken, ...fields, ...(id ? { roleId: id } : {}) });
      onToast(id ? `Saved “${draft.name.trim()}”.` : `Created “${draft.name.trim()}”. Give it to someone under Users.`);
      setDraft(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleting(null);
    try {
      await remove({ sessionToken, roleId: deleting.id });
      onToast(`Deleted “${deleting.name}”.`);
    } catch (err) {
      onToast(friendlyError(err));
    }
  };

  const unusedIdeas = IDEAS.filter((i) => !roles.some((r) => r.name.toLowerCase() === i.name.toLowerCase()));

  return (
    <section className="admin-panel" aria-label="Roles">
      <div className="admin-toolbar">
        <p className="admin-intro">A role lets someone help in this console without making them a full admin. They can never change admins, other people with a role, or themselves.</p>
        <button type="button" className="btn btn--primary" onClick={() => open({ name: '', description: '', accent: 'cobalt', permissions: ['users.view'] })}>
          <Plus size={15} /><span>New role</span>
        </button>
      </div>

      <ul className="admin-roles">
        <li>
          <span className="admin-role-mark tone-marigold"><Shield size={17} aria-hidden /></span>
          <div><h3>Admin</h3><p>Everything, including roles and email changes. Built in.</p></div>
          <span className="admin-role-count">{summary.adminCount} {summary.adminCount === 1 ? 'person' : 'people'}</span>
        </li>
        {roles.map((r) => (
          <li key={r.id}>
            <span className={`admin-role-mark tone-${r.accent}`} aria-hidden="true">{r.name[0]?.toUpperCase()}</span>
            <div>
              <h3>{r.name}</h3>
              {r.description && <p>{r.description}</p>}
              <ul className="admin-role-can">
                {PERMISSION_GROUPS.flatMap((g) => [...g.items]).filter((i) => r.permissions.includes(i.id)).map((i) => <li key={i.id}><Check size={13} aria-hidden />{i.label}</li>)}
              </ul>
            </div>
            <span className="admin-role-count">{r.userCount} {r.userCount === 1 ? 'person' : 'people'}</span>
            <span className="admin-role-actions">
              <button type="button" className="icon-btn" aria-label={`Edit ${r.name}`} title="Edit" onClick={() => open(r)}><Pencil size={16} /></button>
              <button type="button" className="icon-btn icon-btn--danger" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => setDeleting(r)}><Trash2 size={16} /></button>
            </span>
          </li>
        ))}
      </ul>

      {unusedIdeas.length > 0 && (
        <div className="admin-ideas">
          <span>Start from</span>
          {unusedIdeas.map((i) => <button key={i.name} type="button" className="btn btn--secondary btn--sm" onClick={() => open(i)}>{i.name}</button>)}
        </div>
      )}

      <StudioDialog open={!!draft} className="plan-editor-dialog" aria-label={draft?.id ? 'Edit role' : 'New role'} onCancel={() => { if (!busy) setDraft(null); }}
        onClick={(e) => { if (e.target === e.currentTarget && !busy) setDraft(null); }}>
        {draft && (
          <form className="plan-editor" onSubmit={save}>
            <header className="plan-editor__head">
              <h2>{draft.id ? 'Edit role' : 'New role'}</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => !busy && setDraft(null)}><X size={18} /></button>
            </header>
            <div className="plan-editor__scroll">
              {error && <p className="admin-error-banner" role="alert">{error}</p>}
              <div className="plan-form-grid">
                <label className="admin-field"><span>Name</span>
                  <input className="field-input" value={draft.name} maxLength={32} required placeholder="Support" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </label>
                <div className="admin-field"><span>Color</span>
                  <div className="plan-accent-swatches admin-swatches" role="group" aria-label="Color">
                    {ACCENTS.map((a) => <button key={a} type="button" aria-label={a} aria-pressed={draft.accent === a} className={`accent-swatch accent-swatch--${a} ${draft.accent === a ? 'is-selected' : ''}`} onClick={() => setDraft({ ...draft, accent: a })} />)}
                  </div>
                </div>
                <label className="admin-field plan-field--full"><span>What it’s for (optional)</span>
                  <input className="field-input" value={draft.description} maxLength={160} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                </label>
              </div>
              {PERMISSION_GROUPS.map((g) => (
                <fieldset key={g.title} className="admin-perms">
                  <legend>{g.title}</legend>
                  {g.items.map((i) => (
                    <label key={i.id}>
                      <input type="checkbox" checked={draft.permissions.includes(i.id)} disabled={needed(i.id)} onChange={() => toggle(i.id)} />
                      <span><strong>{i.label}</strong><small>{needed(i.id) ? 'Needed by what you chose.' : i.hint}</small></span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
            <footer className="plan-editor__foot">
              {draft.id && roles.find((r) => r.id === draft.id)!?.userCount > 0 && <small className="admin-foot-note">Changes apply at once to everyone with this role.</small>}
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
              <button type="submit" className="btn btn--primary" disabled={busy || !draft.name.trim() || !draft.permissions.length}>{draft.id ? 'Save role' : 'Create role'}</button>
            </footer>
          </form>
        )}
      </StudioDialog>

      {deleting && (
        <ConfirmDialog title={`Delete the role “${deleting.name}”?`} action="Delete role" danger onConfirm={() => void confirmDelete()} onClose={() => setDeleting(null)}>
          {deleting.userCount ? `${deleting.userCount} ${deleting.userCount === 1 ? 'person loses' : 'people lose'} access to this console right away. Their accounts stay.` : 'Nobody has this role right now.'}
        </ConfirmDialog>
      )}
    </section>
  );
}

import { ConfirmDialog } from './ConfirmDialog';
import { copyText } from '../utils/clipboard';
import { StudioDialog } from './StudioDialog';
import React, { useState } from 'react';
import { Copy, Link2, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { ShowToast, Space } from '../types/workspace';
import { appOriginForHost } from '../utils/routes';
import { friendlyError } from '../utils/friendlyError';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { useLanguage, useT } from '../i18n/translations';

const qGetSpaceSharing = makeFunctionReference<'query'>('sharing:getSpaceSharing');
const mCreateOrToggleInvite = makeFunctionReference<'mutation'>('sharing:createOrToggleInvite');
const mAcceptSpaceInvite = makeFunctionReference<'mutation'>('sharing:acceptSpaceInvite');
const mRemoveSpaceMember = makeFunctionReference<'mutation'>('sharing:removeSpaceMember');
const mStopSharingSpace = makeFunctionReference<'mutation'>('sharing:stopSharingSpace');

export const InviteJoinBanner: React.FC<{
  token: string;
  sessionToken: string;
  onJoined: (spaceId: string) => void | Promise<void>;
  onDismiss: () => void;
  onToast: ShowToast;
}> = ({ token, sessionToken, onJoined, onDismiss, onToast }) => {
  const tr = useT();
  const [lang] = useLanguage();
  const acceptMut = useResilientMutation<{ spaceId: string }>(mAcceptSpaceInvite, 'sharing:acceptSpaceInvite');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const handleJoin = async () => {
    setJoining(true);
    setJoinError(null);
    try {
      const res = await acceptMut({ sessionToken, token });
      onToast(lang === 'id' ? 'Berhasil bergabung ke ruang bersama!' : 'Joined shared space!');
      await onJoined(res.spaceId);
    } catch (err) {
      const msg = friendlyError(err, tr('share.deadLink'));
      setJoinError(msg);
      onToast(msg);
    } finally {
      setJoining(false);
    }
  };

  return (
    <StudioDialog onCancel={onDismiss} className="capture-overlay" aria-label={tr('aria.joinSharedSpace')}>
      <div className="capture-card">
        <header className="capture-card__head">
          <span className="capture-card__eyebrow">
            {lang === 'id' ? 'Kamu diundang ke sebuah ruang' : 'You’ve been invited to a space'}
          </span>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onDismiss}>
            <X size={18} />
          </button>
        </header>
        {joinError ? (
          <p className="field-error" role="alert" style={{ margin: 0 }}>
            {joinError}
          </p>
        ) : (
          <p className="muted-hint" style={{ margin: 0 }}>
            {lang === 'id'
              ? 'Bergabung memungkinkanmu melihat dan mengubah pikiran, kartu, tugas, dan desain di dalam satu ruang bersama ini. Ruang pribadimu dan Beranda tetap sepenuhnya pribadi.'
              : 'Joining lets you view and change the thoughts, cards, tasks and designs inside this one shared space. Your own spaces and Home stay completely private.'}
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
            {joinError ? tr('common.close') : tr('common.cancel')}
          </button>
          {!joinError && (
            <button type="button" className="btn btn--primary" disabled={joining} onClick={() => void handleJoin()}>
              <Users size={15} />
              <span>
                {joining
                  ? lang === 'id'
                    ? 'Bergabung…'
                    : 'Joining…'
                  : tr('aria.joinSharedSpace')}
              </span>
            </button>
          )}
        </div>
      </div>
    </StudioDialog>
  );
};

interface SharingInfo {
  spaceName: string;
  invite: { token: string; active: boolean; expiresAt: number } | null;
  members: Array<{ id: string; memberUserId: string; name: string; email: string; joinedAt: number }>;
}

interface ShareSpaceDialogProps {
  space: Space;
  sessionToken: string;
  onClose: () => void;
  onToast: ShowToast;
}

export const ShareSpaceDialog: React.FC<ShareSpaceDialogProps> = ({
  space,
  sessionToken,
  onClose,
  onToast,
}) => {
  const [lang] = useLanguage();
  const tr = useT();
  const { data: info, refetch } = useResilientQuery<SharingInfo | null>(
    qGetSpaceSharing,
    'sharing:getSpaceSharing',
    { sessionToken, spaceId: space.id }
  );
  const toggleInviteMut = useResilientMutation<{ token?: string; active?: boolean }>(
    mCreateOrToggleInvite,
    'sharing:createOrToggleInvite'
  );
  const removeMemberMut = useResilientMutation(mRemoveSpaceMember, 'sharing:removeSpaceMember');
  const stopSharingMut = useResilientMutation(mStopSharingSpace, 'sharing:stopSharingSpace');
  const [busy, setBusy] = useState(false);
  const [expiryDays, setExpiryDays] = useState<number>(7);
  const [localToken, setLocalToken] = useState<{ token: string; active: boolean; expiresAt: number } | null>(null);

  const activeInvite = info?.invite ?? localToken;
  const inviteUrl = activeInvite?.token
    ? `${appOriginForHost()}/invite/${activeInvite.token}`
    : '';

  const [pending, setPending] = useState<SharingInfo['members'][number] | 'all' | null>(null);

  const handleToggle = async (active: boolean) => {
    setBusy(true);
    try {
      const res = await toggleInviteMut({ sessionToken, spaceId: space.id, active, expiresInDays: expiryDays });
      if (active && res?.token) {
        setLocalToken({
          token: res.token,
          active: true,
          expiresAt: expiryDays === 0 ? 0 : Date.now() + expiryDays * 86_400_000,
        });
      } else if (!active) {
        setLocalToken(null);
      }
      void refetch();
      onToast(
        active
          ? expiryDays === 0
            ? lang === 'id'
              ? 'Tautan undangan aktif (tanpa batas waktu)'
              : 'Invite link is on (no expiry until you turn it off)'
            : lang === 'id'
              ? `Tautan undangan aktif (berlaku ${expiryDays} hari)`
              : `Invite link is on (expires in ${expiryDays} days)`
          : lang === 'id'
            ? 'Tautan undangan dimatikan'
            : 'Invite link turned off'
      );
    } catch (err) {
      onToast(friendlyError(err, lang === 'id' ? 'Tidak bisa memperbarui tautan undangan sekarang.' : 'Could not update invite link right now.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (memberUserId: string, name: string) => {
    setBusy(true);
    try {
      await removeMemberMut({ sessionToken, spaceId: space.id, memberUserId });
      void refetch();
      onToast(lang === 'id' ? `${name} dihapus dari ${space.name}` : `Removed ${name} from ${space.name}`);
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStopAll = async () => {
    setBusy(true);
    try {
      await stopSharingMut({ sessionToken, spaceId: space.id });
      setLocalToken(null);
      void refetch();
      onToast(lang === 'id' ? `Berhenti membagikan “${space.name}”` : `Stopped sharing “${space.name}”`);
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <StudioDialog
        className="note-sheet"
        aria-label={tr('aria.shareSpace', { name: space.name })}
        onCancel={onClose}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="note-sheet-content share-space-sheet">
          <header>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} />
              {lang === 'id' ? `Bagikan “${space.name}”` : `Share “${space.name}”`}
            </h3>
            <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}>
              <X size={20} />
            </button>
          </header>

          <div className="share-privacy-box">
            <ShieldCheck size={18} className="share-privacy-box__icon" aria-hidden="true" />
            <div>
              {lang === 'id' ? (
                <>
                  <strong>Yang bisa dilihat teman:</strong> semua isi <em>{space.name}</em>: pikiran, kanvas, papan, tugas, dan <strong>desain</strong>. Mereka juga bisa menambah, mengubah, dan menghapus isinya, termasuk desain.
                  <br />
                  <strong>Yang tetap pribadi:</strong> semua ruang lain dan Berandamu tetap 100% pribadi.
                </>
              ) : (
                <>
                  <strong>What friends can see:</strong> everything inside <em>{space.name}</em>: its thoughts, canvas, board, tasks and <strong>designs</strong>. They can also add, change and delete what’s in it, designs included.
                  <br />
                  <strong>What stays private:</strong> all your other spaces and your Home stay 100% private.
                </>
              )}
            </div>
          </div>

          <div className="share-invite-controls">
            {activeInvite?.active ? (
              <>
                <div className="share-link-row">
                  <input type="text" autoComplete="off" className="field-input" readOnly value={inviteUrl} aria-label={tr('aria.inviteLink')} />
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => {
                      void copyText(inviteUrl, lang === 'id' ? 'Tautan undangan disalin' : 'Invite link copied', onToast);
                    }}
                  >
                    <Copy size={14} /> {tr('common.copy')}
                  </button>
                </div>
                <p className="muted-hint" style={{ margin: 0 }}>
                  {activeInvite.expiresAt === 0
                    ? lang === 'id'
                      ? 'Tanpa batas waktu — tetap aktif sampai kamu mematikannya.'
                      : 'No expiry — stays active until you turn it off.'
                    : lang === 'id'
                      ? `Berlaku hingga ${new Date(activeInvite.expiresAt).toLocaleDateString('id-ID')}.`
                      : `Expires on ${new Date(activeInvite.expiresAt).toLocaleDateString(undefined)}.`}
                </p>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={busy}
                  onClick={() => void handleToggle(false)}
                >
                  {lang === 'id' ? 'Matikan tautan undangan' : 'Turn off invite link'}
                </button>
              </>
            ) : (
              <>
                <h4 className="settings-subheading" id="link-lasts">{tr('share.lasts')}</h4>
                <div className="choice-row" role="group" aria-labelledby="link-lasts">
                  {[
                    [7, lang === 'id' ? '7 hari' : '7 days'],
                    [30, lang === 'id' ? '30 hari' : '30 days'],
                    [0, lang === 'id' ? 'Tanpa batas waktu' : 'No expiry'],
                  ].map(([days, label]) => (
                    <button
                      key={days}
                      type="button"
                      className="choice"
                      aria-pressed={expiryDays === days}
                      onClick={() => setExpiryDays(days as number)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy}
                  onClick={() => void handleToggle(true)}
                >
                  <Link2 size={15} />
                  <span>{busy ? (lang === 'id' ? 'Membuat tautan…' : 'Creating link…') : (lang === 'id' ? 'Buat tautan undangan' : 'Create invite link')}</span>
                </button>
              </>
            )}
          </div>

          {info && info.members.length > 0 && (
            <div className="share-members-block">
              <h4 className="settings-subheading">{tr('share.people', { count: info.members.length })}</h4>
              <ul className="share-members-list">
                {info.members.map((m) => (
                  <li key={m.id} className="share-member-row">
                    <div>
                      <strong>{m.name}</strong>
                      <span>{m.email}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--danger btn--sm"
                      disabled={busy}
                      onClick={() => setPending(m)}
                    >
                      <Trash2 size={13} /> {tr('share.remove')}
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn btn--ghost btn--danger btn--sm"
                disabled={busy}
                onClick={() => setPending('all')}
              >
                {tr('share.stopAll')}
              </button>
            </div>
          )}
        </div>
      </StudioDialog>
      {pending && (
        <ConfirmDialog
          title={pending === 'all' ? tr('share.stopTitle') : tr('share.removeTitle', { name: pending.name })}
          action={pending === 'all' ? tr('share.stop') : tr('share.remove')}
          onClose={() => setPending(null)}
          onConfirm={() => {
            setPending(null);
            if (pending === 'all') void handleStopAll();
            else void handleRemove(pending.memberUserId, pending.name);
          }}
        >
          {pending === 'all'
            ? tr('share.stopBody', { space: space.name })
            : tr('share.removeBody', { email: pending.email, space: space.name })}
        </ConfirmDialog>
      )}
    </>
  );
};

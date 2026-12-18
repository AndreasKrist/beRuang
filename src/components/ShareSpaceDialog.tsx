import { ConfirmDialog } from './ConfirmDialog';
import { copyText } from '../utils/clipboard';
import { StudioDialog } from './StudioDialog';
import React, { useState } from 'react';
import { Copy, Link2, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import { useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import type { ShowToast, Space } from '../types/workspace';
import { friendlyError } from '../utils/friendlyError';

const qGetSpaceSharing = makeFunctionReference<'query'>('sharing:getSpaceSharing');
const mCreateOrToggleInvite = makeFunctionReference<'mutation'>('sharing:createOrToggleInvite');
const mAcceptSpaceInvite = makeFunctionReference<'mutation'>('sharing:acceptSpaceInvite');
const mRemoveSpaceMember = makeFunctionReference<'mutation'>('sharing:removeSpaceMember');
const mStopSharingSpace = makeFunctionReference<'mutation'>('sharing:stopSharingSpace');

export const InviteJoinBanner: React.FC<{
  token: string;
  sessionToken: string;
  onJoined: (spaceId: string) => void;
  onDismiss: () => void;
  onToast: ShowToast;
}> = ({ token, sessionToken, onJoined, onDismiss, onToast }) => {
  const acceptMut = useMutation(mAcceptSpaceInvite);
  const [joining, setJoining] = useState(false);

  const handleJoin = async () => {
    setJoining(true);
    try {
      const res = (await acceptMut({ sessionToken, token })) as { spaceId: string };
      onToast('Joined shared space!');
      onJoined(res.spaceId);
    } catch (err) {
      onToast(friendlyError(err, 'Could not join that space.'));
      onDismiss();
    } finally {
      setJoining(false);
    }
  };

  return (
    <StudioDialog onCancel={onDismiss} className="capture-overlay" aria-label="Join shared space">
      <div className="capture-card">
        <header className="capture-card__head">
          <span className="capture-card__eyebrow">You’ve been invited to a space</span>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onDismiss}>
            <X size={18} />
          </button>
        </header>
        <p className="muted-hint" style={{ margin: 0 }}>
          Joining lets you view and add thoughts, cards, and tasks inside this one shared space. Your own spaces and Home stay completely private.
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={joining} onClick={() => void handleJoin()}>
            <Users size={15} />
            <span>{joining ? 'Joining…' : 'Join shared space'}</span>
          </button>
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
  const info = useQuery(qGetSpaceSharing, { sessionToken, spaceId: space.id }) as SharingInfo | null | undefined;
  const toggleInviteMut = useMutation(mCreateOrToggleInvite);
  const removeMemberMut = useMutation(mRemoveSpaceMember);
  const stopSharingMut = useMutation(mStopSharingSpace);
  const [busy, setBusy] = useState(false);
  const [expiryDays, setExpiryDays] = useState<number>(0);

  const inviteUrl = info?.invite?.token
    ? `${window.location.origin}/invite/${info.invite.token}`
    : '';

  const [pending, setPending] = useState<SharingInfo['members'][number] | 'all' | null>(null);

  const handleToggle = async (active: boolean) => {
    setBusy(true);
    try {
      await toggleInviteMut({ sessionToken, spaceId: space.id, active, expiresInDays: expiryDays });
      onToast(
        active
          ? expiryDays === 0
            ? 'Invite link is on (no expiry until you turn it off)'
            : `Invite link is on (expires in ${expiryDays} days)`
          : 'Invite link turned off'
      );
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (memberUserId: string, name: string) => {
    setBusy(true);
    try {
      await removeMemberMut({ sessionToken, spaceId: space.id, memberUserId });
      onToast(`Removed ${name} from ${space.name}`);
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
      onToast(`Stopped sharing “${space.name}”`);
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
        aria-label={`Share ${space.name}`}
        onCancel={onClose}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="note-sheet-content share-space-sheet">
          <header>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} />
              Share “{space.name}”
            </h3>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <X size={20} />
            </button>
          </header>

          <div className="share-privacy-box">
            <ShieldCheck size={16} />
            <div>
              <strong>What friends can see:</strong> everything inside <em>{space.name}</em> (its thoughts, canvas, board, and tasks), and they can add items to it.
              <br />
              <strong>What stays private:</strong> all your other spaces and your Home stay 100% private.
            </div>
          </div>

          <div className="share-invite-controls">
            {info?.invite?.active ? (
              <>
                <div className="share-link-row">
                  <input type="text" className="field-input" readOnly value={inviteUrl} aria-label="Invite link" />
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => {
                      void copyText(inviteUrl, 'Invite link copied', onToast);
                    }}
                  >
                    <Copy size={14} /> Copy
                  </button>
                </div>
                <p className="muted-hint" style={{ margin: 0 }}>
                  {info.invite.expiresAt === 0
                    ? 'No expiry — stays active until you turn it off.'
                    : `Expires on ${new Date(info.invite.expiresAt).toLocaleDateString()}.`}
                </p>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={busy}
                  onClick={() => void handleToggle(false)}
                >
                  Turn off invite link
                </button>
              </>
            ) : (
              <>
                <div className="choice-row" role="group" aria-label="Link expiry">
                  {[
                    [0, 'No expiry'],
                    [7, '7 days'],
                    [30, '30 days'],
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
                  <span>Create invite link</span>
                </button>
              </>
            )}
          </div>

          {info && info.members.length > 0 && (
            <div className="share-members-block">
              <h4 className="settings-subheading">People in this space ({info.members.length})</h4>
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
                      <Trash2 size={13} /> Remove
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
                Stop sharing completely
              </button>
            </div>
          )}
        </div>
      </StudioDialog>
      {pending && (
        <ConfirmDialog
          title={pending === 'all' ? 'Stop sharing this space?' : 'Remove ' + pending.name + '?'}
          action={pending === 'all' ? 'Stop sharing' : 'Remove'}
          onClose={() => setPending(null)}
          onConfirm={() => {
            setPending(null);
            if (pending === 'all') void handleStopAll();
            else void handleRemove(pending.memberUserId, pending.name);
          }}
        >
          {pending === 'all'
            ? 'Everyone else will lose access to ' + space.name + '.'
            : pending.email + ' will lose access to ' + space.name + '.'}
        </ConfirmDialog>
      )}
    </>
  );
};

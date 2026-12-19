export interface SpaceAccessRecord {
  spaceOwnerId: string;
  spaceClientId: string;
}

export interface SpaceMemberRecord {
  spaceOwnerId: string;
  spaceClientId: string;
  memberUserId: string;
}

export interface SpaceInviteRecord {
  token: string;
  spaceOwnerId: string;
  spaceClientId: string;
  active: boolean;
  expiresAt: number;
}

/**
 * Pure access-control decision helper used by Convex sharing queries/mutations
 * and verified directly by automated two-user security tests.
 */
export function canUserAccessSpace(
  userId: string,
  space: SpaceAccessRecord,
  members: SpaceMemberRecord[]
): 'owner' | 'member' | 'none' {
  if (space.spaceOwnerId === userId) return 'owner';
  const isMember = members.some(
    (m) =>
      m.spaceOwnerId === space.spaceOwnerId &&
      m.spaceClientId === space.spaceClientId &&
      m.memberUserId === userId
  );
  return isMember ? 'member' : 'none';
}

export function isInviteUsable(invite: SpaceInviteRecord | null | undefined, now = Date.now()): boolean {
  if (!invite) return false;
  if (!invite.active) return false;
  // expiresAt === 0 means no time limit (stays active until owner turns it off).
  if (invite.expiresAt > 0 && invite.expiresAt <= now) return false;
  return true;
}

/**
 * People in a shared space may edit and move each other's photos, but only photos that are
 * already in that space. Any other photo must be their own.
 */
export function canUsePhoto(input: { fileOwnerId: string; userId: string; alreadyInSpace: boolean }): boolean {
  return input.fileOwnerId === input.userId || input.alreadyInSpace;
}

/** A link that was turned off or ran out never comes back: sharing again makes a new one. */
export function needsNewInviteToken(invite: SpaceInviteRecord, now = Date.now()): boolean {
  return !isInviteUsable(invite, now);
}

/**
 * Detects whether a concurrent edit from another user happened since the caller last loaded this item.
 */
export function hasConcurrentEditConflict(
  serverUpdatedAt: number,
  expectedUpdatedAt?: number
): boolean {
  if (expectedUpdatedAt === undefined || !Number.isFinite(expectedUpdatedAt)) return false;
  return serverUpdatedAt > expectedUpdatedAt + 2000;
}

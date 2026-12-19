import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUsePhoto,
  canUserAccessSpace,
  hasConcurrentEditConflict,
  isInviteUsable,
  needsNewInviteToken,
} from '../convex/sharingRules.ts';
import { pickLatestThoughts, pickResurfacedThought } from '../src/utils/homeResurface.ts';
import { extractInviteToken, resolvePathname } from '../src/utils/routes.ts';

test('shared space access rules enforce per-space isolation and immediate revocation on removal', () => {
  const spaceA = { spaceOwnerId: 'alice', spaceClientId: 'space-a' };
  const spaceB = { spaceOwnerId: 'alice', spaceClientId: 'space-b' };

  let members = [{ spaceOwnerId: 'alice', spaceClientId: 'space-a', memberUserId: 'bob' }];

  // Alice owns both spaces
  assert.equal(canUserAccessSpace('alice', spaceA, members), 'owner');
  assert.equal(canUserAccessSpace('alice', spaceB, members), 'owner');

  // Bob can ONLY access space-a, NEVER Alice's other space-b
  assert.equal(canUserAccessSpace('bob', spaceA, members), 'member');
  assert.equal(canUserAccessSpace('bob', spaceB, members), 'none');

  // Stranger Eve has zero access
  assert.equal(canUserAccessSpace('eve', spaceA, members), 'none');

  // Once Alice removes Bob, Bob loses access immediately
  members = [];
  assert.equal(canUserAccessSpace('bob', spaceA, members), 'none');
});

test('invite links expire, respect active switch, and resolve /invite/<token> route', () => {
  const now = 1_800_000_000_000;
  assert.equal(
    isInviteUsable({ token: 'abc123456', spaceOwnerId: 'a', spaceClientId: 's', active: true, expiresAt: now + 60_000 }, now),
    true
  );
  assert.equal(
    isInviteUsable({ token: 'abc123456', spaceOwnerId: 'a', spaceClientId: 's', active: false, expiresAt: now + 60_000 }, now),
    false
  );
  assert.equal(
    isInviteUsable({ token: 'abc123456', spaceOwnerId: 'a', spaceClientId: 's', active: true, expiresAt: 0 }, now),
    true
  );
  assert.equal(
    isInviteUsable({ token: 'abc123456', spaceOwnerId: 'a', spaceClientId: 's', active: true, expiresAt: now - 1 }, now),
    false
  );

  assert.equal(resolvePathname('/invite/abcdef123456'), 'invite');
  assert.equal(extractInviteToken('/invite/abcdef123456'), 'abcdef123456');
});

test('shared-space thoughts never leak into Home resurfacing and concurrent edits trigger conflict warning', () => {
  const now = 1_800_000_000_000;
  const thoughts = [
    { id: 'friend-1', spaceId: 'shared', body: 'Friend thought in shared space', tags: [], pinned: false, isFromSharedSpace: true, createdAt: now - 30 * 86400_000, updatedAt: now },
  ];
  assert.equal(pickResurfacedThought(thoughts, [], { now }), null);
  assert.deepEqual(pickLatestThoughts(thoughts), []);

  assert.equal(hasConcurrentEditConflict(10_000, 10_000), false);
  assert.equal(hasConcurrentEditConflict(15_000, 10_000), true);
});

test('people in a shared space can edit each other\'s photos there, and no others', () => {
  const b = { userId: 'user-b' };
  assert.equal(canUsePhoto({ ...b, fileOwnerId: 'user-b', alreadyInSpace: false }), true);
  assert.equal(canUsePhoto({ ...b, fileOwnerId: 'user-a', alreadyInSpace: true }), true);
  assert.equal(canUsePhoto({ ...b, fileOwnerId: 'user-a', alreadyInSpace: false }), false);
});

test('a link that was turned off or ran out gets a new address when sharing starts again', () => {
  const now = 1_000_000;
  const invite = { token: 't', spaceOwnerId: 'a', spaceClientId: 's', active: true, expiresAt: now + 1000 };
  assert.equal(needsNewInviteToken(invite, now), false, 'a working link is kept');
  assert.equal(needsNewInviteToken({ ...invite, active: false }, now), true);
  assert.equal(needsNewInviteToken({ ...invite, expiresAt: now - 1 }, now), true);
});

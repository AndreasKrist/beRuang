import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval(
  'security-cleanup-sessions-ratelimits-orphans',
  { minutes: 30 },
  internal.auth.runSecurityCleanup
);

crons.daily('expire-bear-batches', { hourUTC: 2, minuteUTC: 10 }, internal.bear.expire, {});

crons.daily('font-and-delete-mark-cleanup', { hourUTC: 3, minuteUTC: 20 }, internal.fontCleanup.daily, {});

export default crons;

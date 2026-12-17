import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval(
  'security-cleanup-sessions-ratelimits-orphans',
  { minutes: 30 },
  internal.auth.runSecurityCleanup
);

export default crons;

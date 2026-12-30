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

crons.daily('old-photo-searches', { hourUTC: 3, minuteUTC: 40 }, internal.stockPhotos.clean, {});

crons.interval('design-live-cleanup', { minutes: 10 }, internal.designLive.clean, {});

crons.cron('morning-emails', '0,15,30,45 * * * *', internal.morningMail.run, {});

crons.daily('ended-connections', { hourUTC: 4, minuteUTC: 0 }, internal.oauth.clean, {});

crons.daily('old-changes-of-claude', { hourUTC: 4, minuteUTC: 20 }, internal.claudeActions.clean, {});

crons.daily('deleted-notes-from-claude', { hourUTC: 4, minuteUTC: 10 }, internal.taskNotes.clean, {});

export default crons;

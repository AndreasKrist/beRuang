import { purgeAfterSignOut, stopAfter } from './utils/deviceData';

/*
 * Browser storage belongs to one subdomain each, so signing out visits all of them. This small page
 * clears the one it is on and moves to the next. It only clears after a real sign-out, so a link to
 * it from somewhere else does nothing.
 */
void purgeAfterSignOut().finally(() => {
  window.location.replace(stopAfter(window.location) ?? '/');
});

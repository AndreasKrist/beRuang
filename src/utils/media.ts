/** Older WebKit exposes MediaQueryList as a listener pair only. */
export function watchMedia(media: MediaQueryList, update: () => void) {
  if (media.addEventListener) {
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }
  media.addListener(update);
  return () => media.removeListener(update);
}

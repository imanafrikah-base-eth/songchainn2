/** Said when a profile was changed outside the profile page, so what is on screen follows. */
const EVENT = 'songchainn:profile-changed';

export function announceProfileChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onProfileChanged(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

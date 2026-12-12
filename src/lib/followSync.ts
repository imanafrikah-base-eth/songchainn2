/**
 * Every Follow button keeps its own list of who you follow. When one of them changes it,
 * the rest hear about it here, so no button on the page is left showing the old state.
 */
export interface FollowChange {
  userId: string;
  artistId: string;
  following: boolean;
}

const listeners = new Set<(change: FollowChange) => void>();

export function announceFollow(change: FollowChange) {
  for (const listener of [...listeners]) listener(change);
}

export function onFollowChange(listener: (change: FollowChange) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

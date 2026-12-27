import { useMemo } from 'react';
import { SONGS, type Song } from '@/data/musicData';
import { useFrontStore } from '@/hooks/useFrontStore';
import { usePublishedCatalog } from '@/hooks/usePublishedCatalog';

/**
 * Founding records the Room leaves out because their audio is broken: 40 (the
 * file returns 404) and 213 (the file is under two seconds long). The server's
 * room_founding_songs leaves out the same two.
 */
const UNPLAYABLE_IN_ROOM = new Set(['40', '213']);

/**
 * The Room's records. `songs` is what it plays and takes requests for: the
 * founding catalogue and uploads from verified artists, the same rule
 * room_catalog() keeps on the server. `byId` knows every published upload, so
 * a record already on air is never mistaken for a missing song. Both stay
 * empty until the uploads have loaded.
 */
export function useRoomSongs() {
  const { songs: publishedSongs, isLoading } = usePublishedCatalog();
  const { songOnFront } = useFrontStore();
  const known = useMemo(() => {
    if (isLoading) return [] as Song[];
    const byId = new Map<string, Song>();
    for (const song of [...SONGS, ...publishedSongs]) {
      if (song.audioUrl && !UNPLAYABLE_IN_ROOM.has(song.id) && !byId.has(song.id)) byId.set(song.id, song);
    }
    return [...byId.values()];
  }, [isLoading, publishedSongs]);
  const byId = useMemo(() => new Map(known.map((s) => [s.id, s])), [known]);
  const songs = useMemo(() => known.filter(songOnFront), [known, songOnFront]);
  return { songs, byId, isLoading };
}

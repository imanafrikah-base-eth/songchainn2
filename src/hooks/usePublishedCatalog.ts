import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { ARTISTS, GENRES, type Song, type Artist, type Genre } from '@/data/musicData';
import { registerArtistNames } from '@/lib/slugRoutes';
import { setLiveCatalog } from '@/lib/liveCatalog';

interface PublishedSongRow {
  id: string;
  title: string | null;
  artist_name: string | null;
  audio_url: string | null;
  cover_art_url: string | null;
  artist_image_url: string | null;
  genre: string | null;
  town_square: string | null;
  artist_id: string | null;
  created_at: string | null;
  // jsonb from the audition. The DB does not guarantee its shape, so it is
  // read defensively rather than trusted.
  audition: unknown;
  duration_seconds: number | null;
  release_id: string | null;
  track_number: number | null;
  explicit: boolean | null;
  release_date: string | null;
  // jsonb list of other artists on the record. An entry with collab: true is
  // a true collaboration ("A x B"): the row is A's, credited "A & B", and it
  // also belongs in B's catalogue.
  featured: unknown;
}

interface CollabArtist {
  artistId: string;
  name: string;
}

/** The collaborators on a row, read defensively: only entries with a real artist id and the collab flag. */
function collabsOf(row: PublishedSongRow): CollabArtist[] {
  if (!Array.isArray(row.featured)) return [];
  const out: CollabArtist[] = [];
  for (const f of row.featured as Array<Record<string, unknown> | null>) {
    if (!f || f.collab !== true || f.artistId == null) continue;
    const artistId = String(f.artistId).trim();
    if (!artistId || artistId === row.artist_id || out.some((c) => c.artistId === artistId)) continue;
    out.push({ artistId, name: typeof f.name === 'string' ? f.name.trim() : '' });
  }
  return out;
}

/**
 * The lead artist's own name on a row. A collaboration is credited "A & B",
 * and an artist whose first row is a collaboration must still be addressed
 * as "A", never as "A & B".
 */
function leadNameOf(row: PublishedSongRow): string {
  let name = (row.artist_name ?? '').trim();
  for (const c of collabsOf(row)) {
    if (!c.name) continue;
    const suffix = ` & ${c.name}`;
    if (name.toLowerCase().endsWith(suffix.toLowerCase())) name = name.slice(0, -suffix.length).trim();
  }
  return name;
}

interface ReleaseRow {
  id: string;
  title: string;
  kind: 'single' | 'ep' | 'album' | 'mixtape' | 'compilation';
  cover_art_url: string | null;
}

// One shared empty array so a not-yet-loaded catalog has a stable identity.
const EMPTY_ROWS: PublishedSongRow[] = [];

const TIERS = ['master', 'release', 'raw'] as const;
type QualityTier = (typeof TIERS)[number];

/**
 * The rung an uploaded track landed on. Undefined for anything that predates
 * the audition, which is the entire founding catalog.
 */
function toTier(audition: unknown): QualityTier | undefined {
  const t = (audition as { tier?: unknown } | null)?.tier;
  return typeof t === 'string' && (TIERS as readonly string[]).includes(t) ? (t as QualityTier) : undefined;
}

// Whether a rung has earned a push lives in @/lib/placement, so the front
// store and the song card both read that rule from one place.

function toGenre(value: string | null): Genre {
  // An unknown or missing genre falls back to a neutral one. It used to fall
  // back to 'Afro', which labelled every untagged song from anywhere as Afro.
  return (GENRES as string[]).includes(value ?? '') ? (value as Genre) : 'Alternative';
}

/**
 * Songs published by an admin (via the artist application review flow) live
 * in the `songs` table, separate from the static src/data/musicData.ts
 * catalog. This hook fetches them and shapes them to the same Song/Artist
 * interfaces so pages can merge them into the existing static arrays.
 */
export function usePublishedCatalog() {
  const query = useQuery({
    queryKey: ['published-catalog'],
    queryFn: async (): Promise<PublishedSongRow[]> => {
      // The public read policy already hides a scheduled record until its
      // day; the filter here is only so a stale client never shows one early.
      const today = new Date().toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from('songs')
        .select('id, title, artist_name, audio_url, cover_art_url, artist_image_url, genre, town_square, artist_id, created_at, audition, duration_seconds, release_id, track_number, explicit, release_date, featured')
        .eq('is_published', true)
        .not('artist_id', 'is', null)
        .or(`release_date.is.null,release_date.lte.${today}`)
        // Newest first, with a ceiling. Today the whole catalogue is a few
        // hundred rows and every page wants all of it; the ceiling is there so
        // an unbounded select never becomes the thing that takes the app down
        // once the catalogue is ten times this size. Raise it deliberately.
        .order('created_at', { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data || []) as unknown as PublishedSongRow[];
    },
    staleTime: 30_000,
  });

  // EPs and albums the uploaded tracks sit on. Small table, read once.
  const releasesQuery = useQuery({
    queryKey: ['release-groups', 'all'],
    queryFn: async (): Promise<ReleaseRow[]> => {
      const { data, error } = await supabase
        .from('releases' as never)
        .select('id, title, kind, cover_art_url')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return ((data ?? []) as unknown as ReleaseRow[]);
    },
    staleTime: 60_000,
  });

  // Derived arrays are memoized on the query data so their identity only
  // changes when the rows do. Consumers put `songs`/`artists` in effect deps
  // (PlaylistDetail, for one), and a fresh array every render made those
  // effects re-fire forever.
  // Artists on a break. Their rows stay published in the table only until
  // pause_my_music runs, but their founding records live in the app, so the
  // catalogue has to know who is away either way.
  const pausedQuery = useQuery({
    queryKey: ['paused-artists'],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.from('paused_artists' as never).select('artist_id');
      if (error) throw error;
      return ((data ?? []) as unknown as Array<{ artist_id: string }>).map((r) => String(r.artist_id).toLowerCase());
    },
    staleTime: 60_000,
  });
  const paused = useMemo<ReadonlySet<string>>(() => new Set(pausedQuery.data ?? []), [pausedQuery.data]);

  // Page-only artists (page_only_artists): their music is on their own page and song
  // pages only. IMan, 11 Dec 2026, starting with Geezy2126.
  const pageOnlyQuery = useQuery({
    queryKey: ['page-only-artists'],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.from('page_only_artists' as never).select('artist_id');
      if (error) throw error;
      return ((data ?? []) as unknown as Array<{ artist_id: string }>).map((r) => String(r.artist_id).toLowerCase());
    },
    staleTime: 60_000,
  });
  const pageOnly = useMemo<ReadonlySet<string>>(() => new Set(pageOnlyQuery.data ?? []), [pageOnlyQuery.data]);

  const rows = useMemo(() => {
    const all = query.data ?? EMPTY_ROWS;
    if (!paused.size) return all;
    return all.filter((row) => !row.artist_id || !paused.has(row.artist_id.toLowerCase()));
  }, [query.data, paused]);
  const releaseRows = releasesQuery.data;

  const songs = useMemo<Song[]>(() => {
    const byId = new Map((releaseRows ?? []).map((r) => [r.id, r]));
    return rows
      .filter((row) => row.title && row.artist_name && row.audio_url && row.artist_id)
      .map((row) => {
        const release = row.release_id ? byId.get(row.release_id) : undefined;
        const collabs = collabsOf(row);
        return {
          id: row.id,
          title: row.title!,
          artist: row.artist_name!,
          artistId: row.artist_id!,
          audioUrl: row.audio_url!,
          coverImage: row.cover_art_url ?? release?.cover_art_url ?? undefined,
          duration: row.duration_seconds ?? undefined,
          plays: 0,
          likes: 0,
          townSquare: row.town_square ?? '',
          genre: toGenre(row.genre),
          addedAt: row.created_at ?? undefined,
          qualityTier: toTier(row.audition),
          explicit: row.explicit ?? undefined,
          volume: release?.title ?? 'Single',
          releaseId: release?.id,
          releaseKind: release?.kind,
          trackNumber: row.track_number ?? undefined,
          // One row, one song everywhere. These ids only widen artist-scoped
          // lists (see songInArtistCatalog), so a collaboration is never doubled.
          collabArtistIds: collabs.length ? collabs.map((c) => c.artistId) : undefined,
        };
      });
  }, [rows, releaseRows]);

  const artists = useMemo<Artist[]>(() => {
    const existingArtistIds = new Set(ARTISTS.map((a) => a.id));
    const artistsById = new Map<string, Artist>();
    // A row that is not a collaboration carries the plainest form of the name,
    // so it is read first.
    const ordered = [...rows].sort((a, b) => Number(collabsOf(a).length > 0) - Number(collabsOf(b).length > 0));
    ordered.forEach((row) => {
      if (!row.artist_id || existingArtistIds.has(row.artist_id) || artistsById.has(row.artist_id)) return;
      const name = leadNameOf(row) || 'Unknown Artist';
      artistsById.set(row.artist_id, {
        id: row.artist_id,
        name,
        bio: `${name} releases music on $ongChainn.`,
        // The artist's own location when they gave one, otherwise nothing.
        // No region is assumed for anyone.
        location: row.town_square?.trim() ?? '',
        townSquare: row.town_square ?? '',
        profileImage: row.artist_image_url ?? undefined,
        songs: rows
          .filter((r) => r.artist_id === row.artist_id || collabsOf(r).some((c) => c.artistId === row.artist_id))
          .map((r) => r.id),
        addedAt: row.created_at ?? undefined,
      });
    });
    const list = Array.from(artistsById.values());
    // Artists who joined through the app get their name as their address.
    registerArtistNames(list);
    // Collaborators are addressable by name too, so "A & B" can link to B.
    // Registered after the artists' own rows, so a real artist keeps their slug.
    registerArtistNames(rows.flatMap((r) => collabsOf(r).map((c) => ({ id: c.artistId, name: c.name }))));
    return list;
  }, [rows]);

  // Hand the result to the shared live catalogue, for everything that reads
  // the catalogue without this hook (the player, Mo$ha, lookups by id).
  useEffect(() => {
    if (query.data) setLiveCatalog(query.data, releaseRows ?? null, songs, artists, paused, pageOnly);
  }, [query.data, releaseRows, songs, artists, paused, pageOnly]);

  const listedSongs = useMemo<Song[]>(
    () => (pageOnly.size ? songs.filter((s) => !pageOnly.has(String(s.artistId).toLowerCase())) : songs),
    [songs, pageOnly],
  );

  return {
    /** Songs that may be listed anywhere. Page-only artists are left out. */
    songs: listedSongs,
    /** Every published song, for an artist's own page and song pages. */
    allSongs: songs,
    artists,
    isLoading: query.isLoading,
  };
}

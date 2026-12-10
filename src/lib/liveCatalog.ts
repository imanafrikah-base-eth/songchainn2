import { ARTISTS, CATALOGS, SONGS, buildCatalogs, type Artist, type Catalog, type Song } from '@/data/musicData';

/**
 * The whole catalogue as it stands right now: the founding songs in
 * musicData.ts plus everything published since, held in one place.
 *
 * Code that read SONGS / ARTISTS / CATALOGS directly only ever saw the founding
 * list, so an artist who joined through the app was missing from it. Read from
 * here instead: `useLiveCatalog()` in a component, the plain getters anywhere
 * else (event handlers, the player, jobs). usePublishedCatalog feeds it.
 */
export interface LiveCatalog {
  /** Every song that may be listed anywhere: the Store, search, the Room, mixes. */
  songs: Song[];
  /**
   * Every song, page-only artists included (see page_only_artists). Only an artist's
   * own page and their song pages read this; nothing else lists their music.
   */
  allSongs: Song[];
  artists: Artist[];
  catalogs: Catalog[];
  songById: Map<string, Song>;
  artistById: Map<string, Artist>;
}

function build(songs: Song[], artists: Artist[], catalogs: Catalog[], allSongs: Song[] = songs): LiveCatalog {
  return {
    songs,
    allSongs,
    artists,
    catalogs,
    songById: new Map(allSongs.map((s) => [String(s.id), s])),
    artistById: new Map(artists.map((a) => [String(a.id), a])),
  };
}

const NO_ONE: ReadonlySet<string> = new Set();

let snapshot: LiveCatalog = build(SONGS, ARTISTS, CATALOGS);
let lastSource: unknown = null;
let lastReleases: unknown = null;
let lastPaused: ReadonlySet<string> = NO_ONE;
let lastPageOnly: ReadonlySet<string> = NO_ONE;
const listeners = new Set<() => void>();

/**
 * Called by usePublishedCatalog when its rows change. `source` and `releases`
 * are the query results themselves, which every instance of the hook shares,
 * so many mounted instances still rebuild the catalogue only once.
 */
export function setLiveCatalog(
  source: unknown,
  releases: unknown,
  publishedSongs: Song[],
  publishedArtists: Artist[],
  pausedArtistIds: ReadonlySet<string> = NO_ONE,
  pageOnlyArtistIds: ReadonlySet<string> = NO_ONE,
): void {
  if (source === lastSource && releases === lastReleases && pausedArtistIds === lastPaused && pageOnlyArtistIds === lastPageOnly) return;
  lastSource = source;
  lastReleases = releases;
  lastPaused = pausedArtistIds;
  lastPageOnly = pageOnlyArtistIds;

  // An artist on a break is out of the catalogue altogether, founding records
  // included (those live here, not in a songs row anyone could hide).
  const away = (artistId: string | number | null | undefined) =>
    artistId != null && pausedArtistIds.has(String(artistId).toLowerCase());

  // The founding entry wins where an id is in both.
  const songById = new Map<string, Song>();
  for (const s of SONGS) if (!away(s.artistId)) songById.set(String(s.id), s);
  for (const s of publishedSongs) if (!songById.has(String(s.id))) songById.set(String(s.id), s);
  const artistById = new Map<string, Artist>();
  for (const a of ARTISTS) if (!away(a.id)) artistById.set(String(a.id), a);
  for (const a of publishedArtists) if (!artistById.has(String(a.id))) artistById.set(String(a.id), a);

  const allSongs = Array.from(songById.values());
  // A page-only artist's music stays reachable from their own page and song pages, and
  // is listed nowhere else.
  const songs = pageOnlyArtistIds.size
    ? allSongs.filter((s) => !(s.artistId != null && pageOnlyArtistIds.has(String(s.artistId).toLowerCase())))
    : allSongs;
  snapshot = build(songs, Array.from(artistById.values()), songs.length === SONGS.length ? CATALOGS : buildCatalogs(songs), allSongs);
  listeners.forEach((listener) => listener());
}

export function subscribeLiveCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLiveCatalog(): LiveCatalog {
  return snapshot;
}

export function liveSongs(): Song[] {
  return snapshot.songs;
}

export function liveArtists(): Artist[] {
  return snapshot.artists;
}

export function liveCatalogs(): Catalog[] {
  return snapshot.catalogs;
}

export function findSong(id: string | number | null | undefined): Song | undefined {
  return id == null ? undefined : snapshot.songById.get(String(id));
}

export function findArtist(id: string | number | null | undefined): Artist | undefined {
  return id == null ? undefined : snapshot.artistById.get(String(id));
}

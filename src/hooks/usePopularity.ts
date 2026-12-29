import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { SONGS, ARTISTS, Song, Artist } from '@/data/musicData';
import { usePublishedCatalog } from '@/hooks/usePublishedCatalog';
import type { RealtimeChannel } from '@supabase/supabase-js';

// Merges admin-published songs/artists (stored in the `songs` table) into the
// static musicData catalog, so every popularity/ranking hook below sees them.
function useMergedCatalog() {
  const { songs: publishedSongs, artists: publishedArtists } = usePublishedCatalog();
  const songs = useMemo(() => [...SONGS, ...publishedSongs], [publishedSongs]);
  const artists = useMemo(() => [...ARTISTS, ...publishedArtists], [publishedArtists]);
  return { songs, artists };
}

interface SongPopularity {
  song_id: string | null;
  play_count: number | null;
  like_count: number | null;
  comment_count: number | null;
  share_count: number | null;
  view_count: number | null;
  popularity_score: number | null;
}

const numberOrZero = (value: number | null | undefined) => Number(value || 0);

// Every count here comes from the database. play_count is the sum, done once
// in get_song_popularity(), of a song's stream history (song_stream_history,
// the numbers the catalogue carried before plays were recorded) and every real
// play in song_analytics. Nothing is seeded on the client: a song the RPC has
// not mentioned has zero of everything, and the catalogue is only used to make
// sure every song has a row so lists never have holes.
function mergeSongPopularity(rows: SongPopularity[] | null | undefined, songs: Song[] = SONGS): SongPopularity[] {
  const merged = new Map<string, SongPopularity>();

  songs.forEach((song) => {
    merged.set(song.id, {
      song_id: song.id,
      play_count: 0,
      like_count: 0,
      comment_count: 0,
      share_count: 0,
      view_count: 0,
      popularity_score: null,
    });
  });

  (rows || []).forEach((row) => {
    const songId = String(row.song_id || '').trim();
    if (!songId) return;

    merged.set(songId, {
      song_id: songId,
      play_count: numberOrZero(row.play_count),
      like_count: numberOrZero(row.like_count),
      comment_count: numberOrZero(row.comment_count),
      share_count: numberOrZero(row.share_count),
      view_count: numberOrZero(row.view_count),
      popularity_score: row.popularity_score ?? null,
    });
  });

  return Array.from(merged.values());
}

export interface ArtistFollowerCount {
  artist_id: string;
  follower_count: number;
}

export interface ArtistStreamTotal {
  artist_id: string;
  stream_count: number;
}

interface ProfilePopularity {
  profile_id: string | null;
  user_id: string | null;
  profile_name: string | null;
  profile_picture_url: string | null;
  bio: string | null;
  follower_count: number | null;
  post_count: number | null;
  total_post_likes: number | null;
  view_count: number | null;
  popularity_score: number | null;
}

export interface RankedSong extends Song {
  popularity_score: number;
  db_plays: number;
  db_likes: number;
  db_comments: number;
  db_shares: number;
}

export interface RankedProfile extends ProfilePopularity {
  popularity_score: number;
}

export interface TodayHotSong {
  song: Song;
  playsToday: number;
}

/** The day's counts as the database keeps them, before songs are attached. */
interface TodayCount {
  songId: string;
  playsToday: number;
}

export interface SongPulseCount {
  song_id: string;
  pulse_count: number;
}

// Calculate weighted popularity score for songs using ONLY real database data
function calculateSongScore(dbData?: SongPopularity): number {
  const plays = dbData?.play_count || 0;
  const likes = dbData?.like_count || 0;
  const comments = dbData?.comment_count || 0;
  const shares = dbData?.share_count || 0;
  
  // Weighted scoring: plays (1x), likes (3x), comments (5x), shares (7x)
  return plays + (likes * 3) + (comments * 5) + (shares * 7);
}

let popularityChannel: RealtimeChannel | null = null;
let popularityChannelConsumers = 0;
let popularityChannelTeardownTimer: ReturnType<typeof setTimeout> | null = null;
// ---------------------------------------------------------------------------
// Real-time count broadcast: tells every open screen a play, like or follow landed
// ---------------------------------------------------------------------------
let countsLiveChannel: RealtimeChannel | null = null;

interface CountDeltaPayload {
  type: 'play' | 'like' | 'follow';
  songId?: string;
  artistId?: string;
  delta?: number;
}

/**
 * Word from another screen that a number moved. It is only ever a reason to read
 * the real numbers again, never a +1 on this screen: the live line may already
 * have brought the new number, and adding to it ran ahead of the truth and then
 * fell back.
 */
function handleCountDelta(queryClient: ReturnType<typeof useQueryClient>, p: CountDeltaPayload) {
  if (p.type === 'play') playsMoved(queryClient);
  else if (p.type === 'like') likesMoved(queryClient);
  else if (p.type === 'follow') followsMoved(queryClient);
}

function ensureCountsLiveChannel(queryClient: ReturnType<typeof useQueryClient>): RealtimeChannel {
  if (countsLiveChannel) return countsLiveChannel;
  countsLiveChannel = supabase
    .channel('counts-live', { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'count-delta' }, ({ payload }) => {
      if (payload) handleCountDelta(queryClient, payload as CountDeltaPayload);
    })
    .subscribe();
  return countsLiveChannel;
}

export function broadcastCountDelta(type: 'play' | 'like' | 'follow', data: Omit<CountDeltaPayload, 'type'>): void {
  if (!countsLiveChannel) return;
  try {
    void countsLiveChannel.send({
      type: 'broadcast',
      event: 'count-delta',
      payload: { type, ...data } as CountDeltaPayload,
    });
  } catch { /* non-critical */ }
}

/** At most one read this often, however many plays land together. */
const LIVE_READ_GAP_MS = 1500;
/** The safety net for a moment the live line missed. */
const BACKUP_REFRESH_MS = 30 * 1000;

/**
 * Turns "something happened" into one read of the real numbers: at once when it
 * is quiet, at most every LIVE_READ_GAP_MS in a rush, and not while the app is
 * in the background, where it waits for the listener to come back.
 */
function liveRead(keys: string[]) {
  let lastRead = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waitingForReturn = false;

  const moved = (queryClient: ReturnType<typeof useQueryClient>) => {
    if (document.visibilityState === 'hidden') {
      if (waitingForReturn) return;
      waitingForReturn = true;
      const back = () => {
        if (document.visibilityState === 'hidden') return;
        document.removeEventListener('visibilitychange', back);
        waitingForReturn = false;
        moved(queryClient);
      };
      document.addEventListener('visibilitychange', back);
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      lastRead = Date.now();
      keys.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] }));
    }, Math.max(0, lastRead + LIVE_READ_GAP_MS - Date.now()));
  };
  return moved;
}

/** A stream landed: every number and chart built on streams is read again together. */
export const playsMoved = liveRead(['song-popularity', 'weekly-top-songs', 'today-hot-songs']);
const pulsesMoved = liveRead(['pulse-counts']);
const likesMoved = liveRead(['song-popularity', 'recently-liked-songs']);
const followsMoved = liveRead(['artist-follower-counts']);

function ensurePopularityChannel(queryClient: ReturnType<typeof useQueryClient>) {
  if (popularityChannel) return popularityChannel;

  // Every table named here must exist AND be in the supabase_realtime publication.
  // One that is not makes the server refuse the whole channel: song_popularity and
  // profile_views did, and no play, like or follow arrived live for anyone.
  popularityChannel = supabase
    .channel('popularity-updates')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'song_analytics' }, ({ new: row }) => {
      if ((row as { event_type?: string }).event_type === 'pulse') pulsesMoved(queryClient);
      else playsMoved(queryClient);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'liked_songs' }, () => {
      likesMoved(queryClient);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'liked_artists' }, () => {
      followsMoved(queryClient);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'post_likes' }, () => {
      queryClient.invalidateQueries({ queryKey: ['profile-popularity'] });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'post_comments' }, () => {
      queryClient.invalidateQueries({ queryKey: ['profile-popularity'] });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'user_follows' }, () => {
      queryClient.invalidateQueries({ queryKey: ['profile-popularity'] });
    })
    // The channel can say SUBSCRIBED while the server refuses the tables.
    .on('system', {}, (msg: { status?: string; message?: string }) => {
      if (msg.status === 'error') console.error('[counts] live updates refused:', msg.message);
    })
    .subscribe((status) => {
      // Joined, or joined again after a dropped line: catch up on what was missed.
      if (status === 'SUBSCRIBED') playsMoved(queryClient);
    });

  return popularityChannel;
}

// Hook to subscribe to real-time popularity updates
function usePopularityRealtime() {
  const queryClient = useQueryClient();

  useEffect(() => {
    // Keep exactly one shared realtime channel across hooks/components.
    if (popularityChannelTeardownTimer) {
      clearTimeout(popularityChannelTeardownTimer);
      popularityChannelTeardownTimer = null;
    }
    popularityChannelConsumers += 1;
    ensurePopularityChannel(queryClient);
    ensureCountsLiveChannel(queryClient);

    return () => {
      popularityChannelConsumers = Math.max(0, popularityChannelConsumers - 1);
      if (popularityChannelConsumers === 0) {
        // Delay teardown to survive StrictMode mount/unmount remount cycle in dev.
        popularityChannelTeardownTimer = setTimeout(() => {
          if (popularityChannelConsumers === 0 && popularityChannel) {
            supabase.removeChannel(popularityChannel);
            popularityChannel = null;
          }
          if (popularityChannelConsumers === 0 && countsLiveChannel) {
            supabase.removeChannel(countsLiveChannel);
            countsLiveChannel = null;
          }
          popularityChannelTeardownTimer = null;
        }, 1500);
      }
    };
  }, [queryClient]);
}

// Dozens of cards ask for the same merged list, so it is built once per read.
let mergedCache: { rows: SongPopularity[] | undefined; count: number; merged: SongPopularity[] } | null = null;
function mergedOnce(rows: SongPopularity[] | undefined, songs: Song[]): SongPopularity[] {
  if (!mergedCache || mergedCache.rows !== rows || mergedCache.count !== songs.length) {
    mergedCache = { rows, count: songs.length, merged: mergeSongPopularity(rows, songs) };
  }
  return mergedCache.merged;
}

export function useSongPopularity() {
  usePopularityRealtime();
  const { songs } = useMergedCatalog();

  const { data: rows, isLoading } = useQuery({
    // Not keyed on the catalogue: when it finished loading the key changed and
    // every number on screen fell to zero and climbed back.
    queryKey: ['song-popularity'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_song_popularity');
      // Thrown, so the numbers on screen stay. A failed read used to be shown as zeros.
      if (error) throw error;
      return (data as SongPopularity[]) || [];
    },
    staleTime: 1000 * 10,
    refetchInterval: BACKUP_REFRESH_MS,
    placeholderData: [],
  });

  return { data: useMemo(() => mergedOnce(rows, songs), [rows, songs]), isLoading };
}

export function useProfilePopularity() {
  return useQuery({
    queryKey: ['profile-popularity'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profile_popularity')
        .select('*')
        .order('popularity_score', { ascending: false });
      
      if (error) {
        return [];
      }
      
      return data as ProfilePopularity[];
    },
    staleTime: 1000 * 60 * 5, // 5 minutes
  });
}

/**
 * Hot Today: what the whole of SONGCHAINN has played since midnight CAT,
 * including everything heard in the Room.
 *
 * It empties at midnight CAT and fills again through the day. In between it
 * follows plays as they land (IMan, 28 Dec 2026) and keeps what it is showing
 * while it reads the counts again, so it never blinks out and fills back in,
 * and songs on the same number of plays keep the same order.
 *
 * `fits` says which songs may be shown. It has to be asked here, before the list is cut:
 * a page that filtered the finished ten was left with eight (29 Dec 2026).
 */
export function useTodayHotSongs(limit = 10, fits?: (song: Song) => boolean) {
  usePopularityRealtime();
  // Keyed by today's date in CAT (UTC+2), so the list resets itself at midnight
  // CAT with no bleed from yesterday.
  const CAT_OFFSET_MS = 2 * 60 * 60 * 1000;
  const nowAsCat = new Date(Date.now() + CAT_OFFSET_MS);
  const todayCat = nowAsCat.toISOString().slice(0, 10); // "YYYY-MM-DD" in CAT
  const { songs } = useMergedCatalog();
  // Every song played today. Cut any shorter, the database picks between the many songs
  // tied on one play as it likes, and the list changed from one read to the next.
  const readLimit = 500;

  const query = useQuery({
    // The day is the only thing that resets this list. The catalogue used to be
    // part of the key as well, so every time it finished loading the key
    // changed, the list fell back to empty and Hot Today blinked out and filled
    // again. The counts are matched to songs below instead.
    queryKey: ['today-hot-songs', readLimit, todayCat],
    queryFn: async (): Promise<TodayCount[]> => {
      // Without p_since the database works out midnight CAT itself. Thrown on
      // failure so the list on screen stays as it is.
      const { data, error } = await (supabase as any).rpc('get_today_hot_songs', { p_limit: readLimit });
      if (error) throw error;
      return ((data as any[]) || []).flatMap((row: any) => {
        const songId = row?.song_id ? String(row.song_id) : '';
        return songId ? [{ songId, playsToday: Number(row.plays_today) || 0 }] : [];
      });
    },
    staleTime: BACKUP_REFRESH_MS,
    refetchInterval: BACKUP_REFRESH_MS,
    // What is on screen stays on screen while the new counts arrive.
    placeholderData: keepPreviousData,
  });

  const data = useMemo(() => {
    const byId = new Map(songs.map(s => [String(s.id), s]));
    return (query.data ?? [])
      .slice()
      // Most played first, and the song id breaks a tie the same way every
      // time, so an unchanged day is an unchanged list.
      .sort((a, b) => b.playsToday - a.playsToday || a.songId.localeCompare(b.songId))
      .flatMap(({ songId, playsToday }) => {
        const song = byId.get(songId);
        return song && (!fits || fits(song)) ? [{ song, playsToday }] : [];
      })
      .slice(0, limit) as TodayHotSong[];
  }, [query.data, songs, limit, fits]);

  return {
    data,
    // Nothing has been read yet: the callers that wait for the counts before
    // choosing what to feature still know to wait.
    isPlaceholderData: query.data === undefined,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/** How many of the newest likes are read to find a few different songs. */
const RECENT_LIKES_READ = 100;

/**
 * Songs in the order they were last liked by anyone, newest first, each song
 * once. Refreshes the moment a like lands or is taken back, through the shared
 * realtime channel; returning to the tab catches up on anything missed.
 */
export function useRecentlyLikedSongs() {
  usePopularityRealtime();
  const { songs } = useMergedCatalog();

  const query = useQuery({
    queryKey: ['recently-liked-songs'],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from('liked_songs')
        .select('song_id')
        .order('created_at', { ascending: false })
        .limit(RECENT_LIKES_READ);
      if (error) throw error;
      return [...new Set((data ?? []).map((row) => String(row.song_id)))];
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  return useMemo(() => {
    const byId = new Map(songs.map((s) => [String(s.id), s]));
    return (query.data ?? []).flatMap((id): Song[] => {
      const song = byId.get(id);
      return song ? [song] : [];
    });
  }, [query.data, songs]);
}

export interface WeeklyTopSong {
  song: Song;
  /** Streams in the seven days the chart ranks on. */
  playsWeek: number;
}

/**
 * The Weekly Chart: most played today and in the seven days before it, so a
 * play moves the chart when it happens, not at midnight (founder, 27 Dec 2026).
 * Old days drop off at midnight CAT.
 *
 * Sparkz ranks on the same daily_top_songs (through /feed/signal.json). The
 * database's order is kept as it comes, ties included. That function pads a
 * quiet week with songs nobody played; those are left off, because a chart
 * place has to be earned.
 */
export function useWeeklyTopSongs(limit = 10, fits?: (song: Song) => boolean) {
  usePopularityRealtime();
  const todayCat = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { songs } = useMergedCatalog();
  // Read more than is shown (50 is the most the database gives), so a song that does not
  // fit, or that this device has not loaded yet, cannot leave the list short.
  const readLimit = 50;

  const query = useQuery({
    queryKey: ['weekly-top-songs', readLimit, todayCat],
    queryFn: async (): Promise<{ songId: string; playsWeek: number }[]> => {
      const { data, error } = await (supabase as any).rpc('daily_top_songs', { p_limit: readLimit });
      if (error) throw error;
      return ((data as any[]) || [])
        .map((row) => ({ songId: String(row.song_id), playsWeek: Number(row.plays_week) || 0 }))
        .filter((row) => row.playsWeek > 0);
    },
    staleTime: BACKUP_REFRESH_MS,
    refetchInterval: BACKUP_REFRESH_MS,
    placeholderData: keepPreviousData,
  });

  const data = useMemo(() => {
    const byId = new Map(songs.map((s) => [String(s.id), s]));
    return (query.data ?? [])
      .flatMap(({ songId, playsWeek }): WeeklyTopSong[] => {
        const song = byId.get(songId);
        return song && (!fits || fits(song)) ? [{ song, playsWeek }] : [];
      })
      .slice(0, limit);
  }, [query.data, songs, limit, fits]);

  return { data, isLoading: query.isLoading, isError: query.isError };
}

export function usePulseCounts() {
  return useQuery({
    queryKey: ['pulse-counts'],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('get_pulse_counts');
      if (error) throw error;
      return ((data as any[]) || []).map((row: any) => ({
        song_id: String(row.song_id),
        pulse_count: Number(row.pulse_count),
      })) as SongPulseCount[];
    },
    staleTime: 1000 * 60,
    refetchInterval: 1000 * 60,
  });
}

export function useArtistFollowerCounts() {
  usePopularityRealtime();
  const { artists } = useMergedCatalog();

  return useQuery({
    queryKey: ['artist-follower-counts', artists.length],
    queryFn: async () => {
      const artistIds = artists.map((artist) => artist.id);
      const countsByArtist = new Map<string, number>();
      artistIds.forEach((artistId) => {
        countsByArtist.set(artistId, 0);
      });

      const { data, error } = await (supabase as any).rpc('get_artist_follow_counts', {
        artist_ids: artistIds,
      });
      if (error) throw error;
      ((data as any[]) || []).forEach((row: any) => {
        const artistId = String(row?.artist_id || '').trim();
        if (artistId) countsByArtist.set(artistId, Math.max(0, Math.floor(Number(row?.follower_count) || 0)));
      });

      return Array.from(countsByArtist.entries()).map(([artist_id, follower_count]) => ({
        artist_id,
        follower_count,
      }));
    },
    staleTime: 1000 * 10,
    refetchInterval: BACKUP_REFRESH_MS,
    placeholderData: (shown) => shown ?? artists.map(a => ({ artist_id: a.id, follower_count: 0 })),
  });
}

let totalsCache: { from: SongPopularity[]; totals: ArtistStreamTotal[] } | null = null;

/** Added up from the very same numbers the songs show, so the two always agree. */
export function useArtistStreamTotals() {
  const { songs } = useMergedCatalog();
  const { data: popularity, isLoading } = useSongPopularity();

  const data = useMemo(() => {
    if (totalsCache?.from === popularity) return totalsCache.totals;
    const songToArtist = new Map<string, string>(songs.map((song) => [String(song.id), song.artistId]));
    const totals = new Map<string, number>();
    popularity.forEach((row) => {
      const artistId = songToArtist.get(String(row.song_id || '').trim());
      if (artistId) totals.set(artistId, (totals.get(artistId) || 0) + numberOrZero(row.play_count));
    });
    totalsCache = {
      from: popularity,
      totals: Array.from(totals, ([artist_id, stream_count]) => ({ artist_id, stream_count })),
    };
    return totalsCache.totals;
  }, [popularity, songs]);

  return { data, isLoading };
}

export function useRankedSongs() {
  const { songs } = useMergedCatalog();
  const { data: popularityData, isLoading } = useSongPopularity();
  const { data: pulseCounts } = usePulseCounts();

  const rankedSongsBase: RankedSong[] = songs.map(song => {
    const dbData = popularityData?.find(p => p.song_id === song.id);
    const baseScore = calculateSongScore(dbData);
    const pulseData = pulseCounts?.find(p => p.song_id === song.id);
    const pulseBonus = pulseData ? Math.sqrt(pulseData.pulse_count) : 0;
    const score = baseScore + pulseBonus;

    return {
      ...song,
      plays: dbData?.play_count || 0,
      likes: dbData?.like_count || 0,
      popularity_score: score,
      db_plays: dbData?.play_count || 0,
      db_likes: dbData?.like_count || 0,
      db_comments: dbData?.comment_count || 0,
      db_shares: dbData?.share_count || 0,
    };
  }).sort((a, b) => b.popularity_score - a.popularity_score);
  return { rankedSongs: rankedSongsBase, isLoading };
}

export function useRankedArtists() {
  const { artists } = useMergedCatalog();
  const { rankedSongs, isLoading } = useRankedSongs();

  // Calculate artist popularity based on their songs' performance
  const artistScores = new Map<string, number>();

  rankedSongs.forEach(song => {
    const current = artistScores.get(song.artistId) || 0;
    artistScores.set(song.artistId, current + song.popularity_score);
  });

  const rankedArtists = [...artists].sort((a, b) => {
    const scoreA = artistScores.get(a.id) || 0;
    const scoreB = artistScores.get(b.id) || 0;
    return scoreB - scoreA;
  });

  return { rankedArtists, isLoading };
}

export function useTopProfiles(limit = 10) {
  const { data: profiles, isLoading } = useProfilePopularity();
  
  const topProfiles = (profiles || [])
    .filter(p => p.popularity_score && p.popularity_score > 0)
    .slice(0, limit);
  
  return { topProfiles, isLoading };
}

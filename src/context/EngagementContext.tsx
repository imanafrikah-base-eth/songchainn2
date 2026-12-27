import React, { createContext, useContext, useState, useCallback, ReactNode, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { broadcastCountDelta } from '@/hooks/usePopularity';
import { geoSync, prefetchGeo } from '@/lib/geo';
import { playSourceNow } from '@/lib/playSource';
import { listenGroupNow } from '@/lib/listenGroup';
import { adoptOldOfflinePlays, flushPlays, recordPlay } from '@/lib/playOutbox';
import { useSafePlayerState, useSafePlayerTime } from '@/context/PlayerContext';
import type { RealtimeChannel } from '@supabase/supabase-js';

// Subscribed broadcast channels keyed by channel name — reused across sendPulse calls.
// A channel must be subscribed before .send() works; creating a new one every call
// means nothing is ever actually broadcast.
const pulseChannels = new Map<string, RealtimeChannel>();

function getPulseChannel(channelName: string): RealtimeChannel {
  const existing = pulseChannels.get(channelName);
  if (existing) return existing;
  const ch = supabase.channel(channelName, { config: { broadcast: { self: false } } });
  ch.subscribe();
  pulseChannels.set(channelName, ch);
  return ch;
}

interface EngagementContextType {
  engagementPoints: number;
  currentStreak: number;
  todayPlays: number;
  totalPlays: number;
  likedSongs: Set<string>;
  addPlay: (songId: string) => void;
  toggleLike: (songId: string) => void;
  isLiked: (songId: string) => boolean;
  getPointsBreakdown: () => PointsBreakdown;
  sendPulse: (songId: string, options?: { roomName?: string | null; positionSeconds?: number }) => void;
}

interface PointsBreakdown {
  listening: number;
  likes: number;
  streak: number;
  total: number;
}

const EngagementContext = createContext<EngagementContextType | undefined>(undefined);

// Safe no-op fallback — used when context is unavailable (HMR context-identity reset,
// brief state transitions, or components rendering before the provider mounts).
const ENGAGEMENT_NOOP: EngagementContextType = {
  engagementPoints: 0,
  currentStreak: 0,
  todayPlays: 0,
  totalPlays: 0,
  likedSongs: new Set<string>(),
  addPlay: () => {},
  toggleLike: () => {},
  isLiked: () => false,
  getPointsBreakdown: () => ({ listening: 0, likes: 0, streak: 0, total: 0 }),
  sendPulse: () => {},
};

const POINTS_PER_PLAY = 2;
const POINTS_PER_LIKE = 1;
const STREAK_BONUS = 5;

// A stream counts only after 30 seconds of real playback — the rule Spotify and
// the other major DSPs use.
export const PLAY_THRESHOLD_SECONDS = 30;

const PLAY_DEDUPE_WINDOW_MS = 30_000;
/** A real account id. Farcaster and Facebook sign-ins use fc-/fb- ids that the database cannot store. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * One pulse every three seconds, per person.
 *
 * Half a second was only there to swallow a double tap. A pulse reaches every
 * other listener, so at half a second one enthusiastic thumb can shake the
 * whole app twenty times in ten seconds. Three seconds is still immediate to
 * the person tapping and stops the room being spammed.
 */
const PULSE_DEDUPE_WINDOW_MS = 3000;
/** A counted song heard from inside its first seconds is a new play of it. */
const REPLAY_FROM_SECONDS = 10;
/** How often plays that did not land are sent again. */
const PLAY_RETRY_MS = 60_000;

export function EngagementProvider({ children }: { children: ReactNode }) {
  const { user, isLoading: isAuthLoading } = useAuth();
  const queryClient = useQueryClient();
  
  const [engagementPoints, setEngagementPoints] = useState(() => {
    const saved = localStorage.getItem('songchainn_points');
    return saved ? parseInt(saved, 10) : 0;
  });
  
  const [currentStreak, setCurrentStreak] = useState(() => {
    const saved = localStorage.getItem('songchainn_streak');
    return saved ? parseInt(saved, 10) : 1;
  });
  
  const [todayPlays, setTodayPlays] = useState(() => {
    const saved = localStorage.getItem('songchainn_today_plays');
    return saved ? parseInt(saved, 10) : 0;
  });
  
  const [totalPlays, setTotalPlays] = useState(() => {
    const saved = localStorage.getItem('songchainn_total_plays');
    return saved ? parseInt(saved, 10) : 0;
  });
  
  const [likedSongs, setLikedSongsState] = useState<Set<string>>(new Set());
  const [isInitialized, setIsInitialized] = useState(false);
  const lastPlayRef = useRef<{ songId: string; at: number } | null>(null);
  const lastPulseAtRef = useRef<number>(0);
  const playChannelRef = useRef<BroadcastChannel | null>(null);
  const likeInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const raw = localStorage.getItem('songchainn_last_play');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { songId?: string; at?: number };
      if (typeof parsed.songId === 'string' && typeof parsed.at === 'number') {
        lastPlayRef.current = { songId: parsed.songId, at: parsed.at };
      }
    } catch {
      void 0;
    }
  }, []);

  // Cross-tab play deduplication via BroadcastChannel
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return;
    const channel = new BroadcastChannel('songchainn:plays');
    playChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<{ songId: string; at: number }>) => {
      const { songId, at } = event.data;
      if (songId && at) lastPlayRef.current = { songId, at };
    };
    return () => {
      channel.close();
      playChannelRef.current = null;
    };
  }, []);

  useEffect(() => {
    const syncLikesFromDatabase = async () => {
      if (user) {
        const { data, error } = await supabase
          .from('liked_songs')
          .select('song_id')
          .eq('user_id', user.id);
        if (error) {
          if (import.meta.env.DEV) {
            console.error('Failed to sync liked songs from Supabase', error);
          }
          setLikedSongsState(new Set());
        } else {
          setLikedSongsState(new Set((data || []).map((r: any) => r.song_id).filter(Boolean)));
        }
      } else {
        const saved = localStorage.getItem('songchainn_likes');
        setLikedSongsState(saved ? new Set(JSON.parse(saved)) : new Set());
      }
      setIsInitialized(true);
    };

    syncLikesFromDatabase();
  }, [user]);

  // Persist to localStorage
  useEffect(() => {
    localStorage.setItem('songchainn_points', engagementPoints.toString());
  }, [engagementPoints]);

  useEffect(() => {
    localStorage.setItem('songchainn_streak', currentStreak.toString());
  }, [currentStreak]);

  useEffect(() => {
    localStorage.setItem('songchainn_today_plays', todayPlays.toString());
  }, [todayPlays]);

  useEffect(() => {
    localStorage.setItem('songchainn_total_plays', totalPlays.toString());
  }, [totalPlays]);

  useEffect(() => {
    // Only persist to localStorage for non-authenticated users
    if (!user && isInitialized) {
      localStorage.setItem('songchainn_likes', JSON.stringify([...likedSongs]));
    }
  }, [likedSongs, user, isInitialized]);

  const ensureAnonymousId = () => {
    const key = 'songchainn_anon_id';
    try {
      const existing = localStorage.getItem(key);
      if (existing) return existing;
      const maybeCrypto = globalThis.crypto as Crypto | undefined;
      let next: string;
      if (maybeCrypto && 'randomUUID' in maybeCrypto && typeof maybeCrypto.randomUUID === 'function') {
        next = maybeCrypto.randomUUID();
      } else {
        next = `anon-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      }
      localStorage.setItem(key, next);
      return next;
    } catch {
      return 'anon';
    }
  };

  // Learn the city once per session, early, so the first play already has it.
  useEffect(() => {
    void prefetchGeo();
  }, []);

  const addPlay = useCallback((songId: string) => {
    const now = Date.now();
    const last = lastPlayRef.current;
    if (last && last.songId === songId && now - last.at < PLAY_DEDUPE_WINDOW_MS) return;
    lastPlayRef.current = { songId, at: now };
    localStorage.setItem('songchainn_last_play', JSON.stringify({ songId, at: now }));
    playChannelRef.current?.postMessage({ songId, at: now });

    setTodayPlays(prev => prev + 1);
    setTotalPlays(prev => prev + 1);
    setEngagementPoints(prev => prev + POINTS_PER_PLAY);

    // Optimistic update: increment play count in cache immediately
    queryClient.setQueriesData({ queryKey: ['song-popularity'] }, (old: any[] | undefined) => {
      if (!old) return old;
      return old.map((item: any) =>
        String(item.song_id) === String(songId)
          ? { ...item, play_count: (item.play_count || 0) + 1 }
          : item
      );
    });
    // Where the play came from and roughly where the listener is, for the
    // artist's activity board. Both are attached here, once, so no call site
    // has to remember; see src/lib/playSource.ts and src/lib/geo.ts.
    const geo = geoSync();
    // Kept on the device first, then sent, and sent again until it lands.
    void recordPlay({
      song_id: songId,
      // Farcaster and Facebook sign-ins carry an fc-/fb- id that is not an
      // account id, and the database refused every play they made. A listen is
      // a listen: those are kept without a listener attached.
      user_id: user?.id && UUID_RE.test(user.id) ? user.id : null,
      source: playSourceNow(),
      city: geo.city,
      country: geo.country,
      // A listen in the Room or in a battle belongs to one shared play. Every
      // listener still records their own, and the stream count counts the
      // shared play once. See src/lib/listenGroup.ts.
      group_key: listenGroupNow(songId),
    }).then((counted) => {
      if (!counted) return;
      // Everybody else's screen counts it only once the server has it. This
      // used to go out before the insert, so a refused play showed up on the
      // artist's page and then vanished: N3M3SIS watched 1548 turn to 1546.
      broadcastCountDelta('play', { songId });
      queryClient.invalidateQueries({ queryKey: ['song-popularity'] });
      queryClient.invalidateQueries({ queryKey: ['artist-stream-totals'] });
      queryClient.invalidateQueries({ queryKey: ['weekly-top-songs'] });
      // Hot Today is deliberately left alone. It is the day's story, read
      // every few minutes; asking for it again on every single play is what
      // made it reshuffle under the founder's eyes while he listened.
    });
  }, [user, queryClient]);

  // Plays that did not land go again: when the app opens, when the line comes
  // back, and every minute in between.
  useEffect(() => {
    // Not while signing in: the session is not ready, and a play sent now
    // would be kept without its listener.
    if (isAuthLoading) return;
    adoptOldOfflinePlays(user?.id && UUID_RE.test(user.id) ? user.id : null, PLAY_THRESHOLD_SECONDS);
    const flush = () => {
      void flushPlays().then((landed) => {
        if (!landed) return;
        queryClient.invalidateQueries({ queryKey: ['song-popularity'] });
        queryClient.invalidateQueries({ queryKey: ['weekly-top-songs'] });
      });
    };
    flush();
    const timer = setInterval(flush, PLAY_RETRY_MS);
    window.addEventListener('online', flush);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', flush);
    };
  }, [user, isAuthLoading, queryClient]);

  const sendPulse = useCallback((songId: string, options?: { roomName?: string | null; positionSeconds?: number }) => {
    if (!songId) return;
    const now = Date.now();
    if (now - lastPulseAtRef.current < PULSE_DEDUPE_WINDOW_MS) return;
    lastPulseAtRef.current = now;

    const anonymousUserId = ensureAnonymousId();
    const payload = {
      songId,
      timestamp: new Date(now).toISOString(),
      anonymousUserId,
      roomId: options?.roomName || null,
    };

    window.dispatchEvent(new CustomEvent('songchainn:pulse', {
      detail: {
        songId,
        userId: user?.id ?? null,
        source: 'local',
        timestamp: payload.timestamp,
      },
    }));

    // Broadcast to other online users via Supabase Realtime.
    // Channel must be subscribed before .send() — getPulseChannel handles that.
    const channelName = `pulse-${payload.roomId || 'global'}`;
    void getPulseChannel(channelName).send({
      type: 'broadcast',
      event: 'pulse',
      payload: { songId, userId: user?.id ?? null, timestamp: payload.timestamp },
    });

    // Optimistic update: increment pulse count immediately
    queryClient.setQueryData(['pulse-counts'], (old: any[] | undefined) => {
      if (!old) return old;
      const existing = old.find((p: any) => String(p.song_id) === String(songId));
      if (existing) {
        return old.map((p: any) =>
          String(p.song_id) === String(songId)
            ? { ...p, pulse_count: (p.pulse_count || 0) + 1 }
            : p
        );
      }
      return [...old, { song_id: songId, pulse_count: 1 }];
    });

    (async () => {
      try {
        // A DB trigger on song_analytics (create_song_pulse_social_post) creates
        // the matching feed post server-side, with its own 4h-per-song cooldown.
        const positionSeconds =
          typeof options?.positionSeconds === 'number' && Number.isFinite(options.positionSeconds) && options.positionSeconds >= 0
            ? options.positionSeconds
            : null;
        await supabase.from('song_analytics').insert({
          event_type: 'pulse',
          song_id: songId,
          user_id: user?.id ?? null,
          position_seconds: positionSeconds,
        } as any);
        queryClient.invalidateQueries({ queryKey: ['pulse-counts'] });
      } catch {
        if (import.meta.env.DEV) {
          console.error('Failed to record pulse event');
        }
      }
    })();
  }, [user, queryClient]);

  const toggleLike = useCallback(async (songId: string) => {
    if (likeInFlightRef.current.has(songId)) return;
    likeInFlightRef.current.add(songId);

    const isCurrentlyLiked = likedSongs.has(songId);

    // Optimistically update UI — heart state and global like count
    setLikedSongsState(prev => {
      const newLikes = new Set(prev);
      if (isCurrentlyLiked) {
        newLikes.delete(songId);
        setEngagementPoints(p => Math.max(0, p - POINTS_PER_LIKE));
      } else {
        newLikes.add(songId);
        setEngagementPoints(p => p + POINTS_PER_LIKE);
      }
      return newLikes;
    });
    const likeDelta = isCurrentlyLiked ? -1 : 1;
    queryClient.setQueriesData({ queryKey: ['song-popularity'] }, (old: any[] | undefined) => {
      if (!old) return old;
      return old.map((item: any) =>
        String(item.song_id) === String(songId)
          ? { ...item, like_count: Math.max(0, (item.like_count || 0) + likeDelta) }
          : item
      );
    });
    broadcastCountDelta('like', { songId, delta: likeDelta });

    try {
      if (user) {
        if (isCurrentlyLiked) {
          const { error } = await supabase.from('liked_songs').delete().eq('user_id', user.id).eq('song_id', songId);
          if (error) throw error;
        } else {
          // A DB trigger on liked_songs (create_song_like_social_post) creates the
          // matching feed post server-side, at most once per user+song.
          const { error: insertError } = await supabase.from('liked_songs').insert({ user_id: user.id, song_id: songId } as any);
          if (insertError) throw insertError;
        }
        // Immediately refresh global like counts without waiting for realtime
        queryClient.invalidateQueries({ queryKey: ['song-popularity'] });
        queryClient.invalidateQueries({ queryKey: ['recently-liked-songs'] });
      }
    } catch (error) {
      // Revert optimistic update
      setLikedSongsState(prev => {
        const reverted = new Set(prev);
        if (isCurrentlyLiked) {
          reverted.add(songId);
          setEngagementPoints(p => p + POINTS_PER_LIKE);
        } else {
          reverted.delete(songId);
          setEngagementPoints(p => Math.max(0, p - POINTS_PER_LIKE));
        }
        return reverted;
      });
      if (import.meta.env.DEV) {
        console.error('Failed to toggle like', error);
      }
    } finally {
      likeInFlightRef.current.delete(songId);
    }
  }, [user, likedSongs]);

  const isLiked = useCallback((songId: string) => {
    return likedSongs.has(songId);
  }, [likedSongs]);

  const getPointsBreakdown = useCallback((): PointsBreakdown => {
    const listening = totalPlays * POINTS_PER_PLAY;
    const likes = likedSongs.size * POINTS_PER_LIKE;
    const streak = (currentStreak - 1) * STREAK_BONUS;
    return {
      listening,
      likes,
      streak,
      total: listening + likes + streak,
    };
  }, [totalPlays, likedSongs.size, currentStreak]);

  return (
    <EngagementContext.Provider value={{
      engagementPoints,
      currentStreak,
      todayPlays,
      totalPlays,
      likedSongs,
      addPlay,
      toggleLike,
      isLiked,
      getPointsBreakdown,
      sendPulse,
    }}>
      <StreamCounter />
      {children}
    </EngagementContext.Provider>
  );
}

/**
 * Every listen, wherever it happens, counted once.
 *
 * Counting used to live inside the player's own bar, so a song only counted on
 * a page that drew that bar. The Room and the feed never draw it, so listening
 * in the Room or scrolling the feed with a song on counted nothing at all.
 * It lives here now, beside the player itself, so anywhere a song reaches half
 * a minute it is a stream: the Room, a battle, the feed, a world, the landing
 * page before anyone has signed in.
 */
function StreamCounter() {
  const playerState = useSafePlayerState();
  const playerTime = useSafePlayerTime();
  const { addPlay } = useEngagement();
  const songId = playerState?.currentSong?.id ?? null;
  const isPlaying = Boolean(playerState?.isPlaying);
  const currentTime = playerTime?.currentTime ?? 0;

  const countedSongRef = useRef<string | null>(null);

  useEffect(() => {
    if (!songId || !isPlaying) return;
    // Back at the start: played again or on repeat, and that is another stream
    // once it reaches half a minute too. It used to count only the first time.
    if (countedSongRef.current === songId && currentTime < REPLAY_FROM_SECONDS) countedSongRef.current = null;
    if (countedSongRef.current === songId) return;
    if (currentTime < PLAY_THRESHOLD_SECONDS) return;
    countedSongRef.current = songId;
    addPlay(songId);
  }, [songId, isPlaying, currentTime, addPlay]);

  return null;
}

export function useEngagement() {
  const context = useContext(EngagementContext);
  if (context === undefined) {
    if (import.meta.env.DEV) {
      console.warn('[EngagementContext] useEngagement called outside provider — returning no-op. This is usually a Vite HMR context-identity reset; a full page reload will fix it.');
    }
    return ENGAGEMENT_NOOP;
  }
  return context;
}

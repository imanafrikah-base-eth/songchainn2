import { createContext, useContext, useState, useRef, useCallback, useEffect, ReactNode, useMemo } from 'react';
import { Song } from '@/data/musicData';
import { liveSongs } from '@/lib/liveCatalog';
import { supabase } from '@/integrations/supabase/client';
import { setRoomListening } from '@/lib/playSource';
import { mixFor } from '@/lib/djMix';
import { moveGains, sameArtist } from '@/lib/djBrain';
import { toast } from 'sonner';
import { copyLimit, downloadAhead, hasCopy, keepOnlyAhead, savingData, takeSavedCopy, trackSrc } from '@/lib/trackAhead';

/** Further from the Room than this, a listener is moved to it. Closer, the music is left alone. */
const ROOM_REJOIN_SECONDS = 15;

/** Nothing more is needed from the network for this record. */
function isAllHere(audio: HTMLAudioElement): boolean {
  if (audio.src.startsWith('blob:')) return true;
  const { buffered, duration, currentTime } = audio;
  for (let i = 0; i < buffered.length; i += 1) {
    if (buffered.start(i) <= currentTime + 0.5 && buffered.end(i) >= duration - 1) return true;
  }
  return false;
}

/** Keep a copy of the record playing, once it has settled in and only if the browser has not
 *  taken all of it already. */
function copyPlaying(audio: HTMLAudioElement, url: string) {
  if (audio.currentTime < 5 || isAllHere(audio)) return;
  downloadAhead(url, copyLimit());
}

/** The line is gone but the song is on the device: play it from there. */
const canPlayCopy = (audio: HTMLAudioElement, url: string) => hasCopy(url) && !audio.src.startsWith('blob:');

/** Where the Room's schedule says every listener should be right now. */
export interface RoomSyncTarget {
  /** The scheduled play, so the same song played again (a rewind) is seen as new. */
  playId: number;
  song: Song;
  /** Seconds into `song`. */
  position: number;
  next: Song | null;
  /** When `next` starts, on this device's clock. */
  nextStartsAtMs: number | null;
}

// Split context for better performance - components only re-render for what they need
interface PlayerStateContext {
  currentSong: Song | null;
  isPlaying: boolean;
  queue: Song[];
  isRoomMode: boolean;
  isRoomHidden: boolean;
}

interface PlayerTimeContext {
  currentTime: number;
  duration: number;
}

interface PlayerActionsContext {
  playSong: (song: Song, options?: { userAddress?: string; hasOwnership?: boolean; force?: boolean; startTime?: number }) => void;
  togglePlay: () => void;
  pause: () => void;
  /** Close the player: nothing playing, nothing shown. Leaves the Room too. */
  stop: () => void;
  play: () => void;
  seekTo: (time: number) => void;
  setVolume: (volume: number) => void;
  playNext: () => void;
  playPrevious: () => void;
  addToQueue: (song: Song) => void;
  /** keepOrder: the order is the point (a DJ set), so the player's own shuffle steps aside. */
  playQueue: (songs: Song[], options?: { startIndex?: number; keepOrder?: boolean }) => void;
  jumpToIndex: (index: number) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  volume: number;
  repeatMode: 'off' | 'all' | 'one';
  setRepeatMode: (mode: 'off' | 'all' | 'one') => void;
  shuffleMode: boolean;
  toggleShuffle: () => void;
  enterRoomMode: (playlist: Song[], options?: { startIndex?: number; startTime?: number }) => Promise<boolean>;
  /** Hold the player to the Room's schedule: the song on now, where it is, and what comes next. */
  syncRoom: (target: RoomSyncTarget) => void;
  exitRoomMode: () => Promise<void>;
  hideRoom: () => void;
  showRoom: () => void;
  /** Dip the music for a moment so a Room sound can be heard over it, then bring it back. */
  duckFor: (depth: number, holdMs: number) => void;
}

// The volume you set last time is the volume you get this time. Stored as a
// 0..1 number; anything unreadable falls back to the 0.8 default.
const VOLUME_STORAGE_KEY = 'songchainn:volume';
const DEFAULT_VOLUME = 0.8;

function readStoredVolume(): number {
  if (typeof window === 'undefined') return DEFAULT_VOLUME;
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw === null) return DEFAULT_VOLUME;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_VOLUME;
    return Math.max(0, Math.min(1, parsed));
  } catch {
    return DEFAULT_VOLUME;
  }
}

function writeStoredVolume(value: number) {
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(value));
  } catch {
    void 0;
  }
}

// Tells the OS where playback is so lock screens and earbuds can show a
// scrubber. Guarded and swallowed: an unsupported browser or a NaN duration
// must never take the player down.
function reportPositionState(audio: HTMLAudioElement) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const session = navigator.mediaSession as MediaSession & { setPositionState?: (state?: MediaPositionState) => void };
  if (typeof session.setPositionState !== 'function') return;
  const duration = audio.duration;
  const position = audio.currentTime;
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;
  try {
    session.setPositionState({
      duration,
      playbackRate: 1,
      position: Math.max(0, Math.min(duration, position)),
    });
  } catch {
    void 0;
  }
}

const PlayerStateCtx = createContext<PlayerStateContext | undefined>(undefined);
const PlayerTimeCtx = createContext<PlayerTimeContext | undefined>(undefined);
const PlayerActionsCtx = createContext<PlayerActionsContext | undefined>(undefined);

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Picks 3-5 unplayed tracks to keep the session going once the queue runs out:
// same artist(s) as the queue first, then same genre(s), then a random sample —
// always excluding anything already in the queue or already played this session.
function pickAutoplayContinuation(currentQueue: Song[], playedIds: Set<string>): Song[] {
  const targetCount = 3 + Math.floor(Math.random() * 3); // 3-5
  const excluded = new Set(playedIds);
  currentQueue.forEach(song => excluded.add(song.id));

  const artistIds = new Set(currentQueue.map(song => song.artistId));
  const genres = new Set(currentQueue.map(song => song.genre));

  const picks: Song[] = [];
  const take = (pool: Song[]) => {
    for (const song of shuffleArray(pool)) {
      if (picks.length >= targetCount) break;
      if (excluded.has(song.id)) continue;
      excluded.add(song.id);
      picks.push(song);
    }
  };

  const pool = liveSongs();
  take(pool.filter(song => artistIds.has(song.artistId) && !excluded.has(song.id)));
  if (picks.length < targetCount) {
    take(pool.filter(song => genres.has(song.genre) && !excluded.has(song.id)));
  }
  if (picks.length < targetCount) {
    take(pool.filter(song => !excluded.has(song.id)));
  }

  // Never the same artist twice running, where the picks allow it.
  const ordered: Song[] = [];
  let last: Song | undefined = currentQueue[currentQueue.length - 1];
  while (picks.length) {
    const i = Math.max(0, picks.findIndex((s) => !sameArtist(last, s)));
    last = picks.splice(i, 1)[0];
    ordered.push(last);
  }
  return ordered;
}

/** iPhones ignore volume set by a page, so two records would play over each other at full. */
let volumeWorks: boolean | null = null;
function canMixByVolume() {
  if (volumeWorks === null) {
    const probe = new Audio();
    probe.volume = 0.5;
    volumeWorks = Math.abs(probe.volume - 0.5) < 0.01;
  }
  return volumeWorks;
}

/** The planned DJ move between two records, shortened to a cut where it cannot be mixed. */
function plannedMix(from: string | null | undefined, to: string | null | undefined) {
  const plan = mixFor(from, to);
  return plan && !canMixByVolume() ? { ...plan, move: 'cut' as const, seconds: 0.5 } : plan;
}

/** Random, but never the same artist twice running when anyone else is in the queue. The pick
 *  is kept until the song changes, so the one downloaded ahead is the one that plays. */
function pickShuffled(current: Song, queue: Song[], kept: { current: { fromId: string; id: string } | null }): number {
  const at = queue.findIndex((s) => s.id === current.id);
  const known = kept.current?.fromId === current.id ? queue.findIndex((s) => s.id === kept.current?.id) : -1;
  if (known >= 0 && known !== at) return known;
  const others = queue.map((_, i) => i).filter((i) => i !== at);
  const fresh = others.filter((i) => !sameArtist(current, queue[i]));
  const from = fresh.length ? fresh : others;
  const picked = from.length ? from[Math.floor(Math.random() * from.length)] : at;
  kept.current = queue[picked] ? { fromId: current.id, id: queue[picked].id } : null;
  return picked;
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => readStoredVolume());
  const [queue, setQueue] = useState<Song[]>(() => liveSongs());
  const [isCrossfading, setIsCrossfading] = useState(false);
  const [audioVersion, setAudioVersion] = useState(0);
  const [isRoomMode, setIsRoomMode] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [shuffleMode, setShuffleMode] = useState(false);
  const [isRoomHidden, setIsRoomHidden] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('room_hidden') === 'true';
    } catch {
      return false;
    }
  });
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const nextAudioRef = useRef<HTMLAudioElement | null>(null);
  const playNextRef = useRef<(auto?: boolean) => void>(() => {});
  const forceSetSongRef = useRef<(song: Song, options?: { startTime?: number; shouldPlay?: boolean; live?: boolean }) => Promise<boolean>>(async () => false);
  const crossfadeTriggeredRef = useRef(false);
  const isCrossfadingRef = useRef(false);
  // The change under way: its number, and how to finish it now (null while the record loads).
  const mixIdRef = useRef(0);
  const finishMixRef = useRef<(() => void) | null>(null);
  // The record still loading for a change, so a second tap does not start its load over.
  const loadingSongIdRef = useRef<string | null>(null);
  // That record itself, when its load began, and whether it was the player's own change.
  const loadingRef = useRef<{ song: Song; since: number; planned: boolean } | null>(null);
  // The next record would not load: it comes in when the one playing has run out.
  const nextAtEndRef = useRef<Song | null>(null);
  // The next song on shuffle, picked early so it can be downloaded before it is due.
  const shufflePickRef = useRef<{ fromId: string; id: string } | null>(null);
  // Someone tapped for this change, so it comes in on the short fade, not the long DJ move.
  const hurryMixRef = useRef(false);
  const volumeRef = useRef(readStoredVolume());
  // Where the volume was before M muted it, so M again brings it back.
  const lastAudibleVolumeRef = useRef(volumeRef.current > 0 ? volumeRef.current : DEFAULT_VOLUME);
  const queueRef = useRef<Song[]>(liveSongs());
  const currentSongRef = useRef<Song | null>(null);
  const playHistoryRef = useRef<Set<string>>(new Set());
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const isRoomModeRef = useRef(false);
  // Each load of a record has a number, so a late answer from an old one is ignored.
  const loadIdRef = useRef(0);
  // Where the record loading now will start. Until it gets there it is silent and its clock is not shown.
  const pendingSeekRef = useRef<number | null>(null);
  // The player's network: when sound data last arrived, when we last reloaded, how many tries,
  // and whether this listener is on the way back to the Room after a long drop.
  const roomHealthRef = useRef({ heardAt: 0, reloadedAt: 0, tries: 0, rejoining: false });
  // The scheduled play this device is on. A new one of the same song is a rewind.
  const roomPlayIdRef = useRef<number | null>(null);
  // The Room's next song and when it is due, set by syncRoom.
  const roomNextRef = useRef<{ song: Song; startsAtMs: number } | null>(null);
  const roomRestoreRef = useRef<{
    queue: Song[];
    currentSong: Song | null;
    isPlaying: boolean;
    currentTime: number;
  } | null>(null);
  const crossfadeDuration = 2600;
  const crossfadeThreshold = 2.6;
  // How early the change out of the record playing starts: a planned DJ move overlaps longer.
  const mixLeadRef = useRef(crossfadeThreshold);

  // Initialize audio elements - runs once on mount
  useEffect(() => {
    const current = new Audio();
    current.preload = 'auto';
    current.volume = volumeRef.current;

    const next = new Audio();
    next.preload = 'auto';
    next.volume = 0;

    audioRef.current = current;
    nextAudioRef.current = next;
    setAudioVersion(v => v + 1);

    return () => {
      current.pause();
      current.src = '';
      next.pause();
      next.src = '';
      audioRef.current = null;
      nextAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    volumeRef.current = volume;
    const current = audioRef.current;
    if (!current) return;
    if (!isCrossfading) current.volume = volume;
  }, [volume, isCrossfading, audioVersion]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    currentSongRef.current = currentSong;
    if (currentSong) playHistoryRef.current.add(currentSong.id);
  }, [currentSong]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    isRoomModeRef.current = isRoomMode;
    // A listen in room mode is the Room's, on whatever page it is heard.
    setRoomListening(isRoomMode);
    // Out of the Room, the records fetched ahead for it are let go.
    if (!isRoomMode) keepOnlyAhead([], [audioRef.current?.src ?? '', nextAudioRef.current?.src ?? '']);
  }, [isRoomMode]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || 0);
      crossfadeTriggeredRef.current = false;
      reportPositionState(audio);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
    };
  }, [audioVersion]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleTimeUpdate = () => {
      if (isCrossfadingRef.current) {
        // Mid mix the record on screen is the one coming in, so its clock is the one shown.
        const incoming = nextAudioRef.current;
        if (finishMixRef.current && incoming) {
          setCurrentTime(incoming.currentTime);
          if (Number.isFinite(incoming.duration)) setDuration(incoming.duration);
        }
        return;
      }
      if (pendingSeekRef.current !== null) return;
      setCurrentTime(audio.currentTime);
      reportPositionState(audio);

      // Trigger crossfade when approaching end of song
      const timeRemaining = audio.duration - audio.currentTime;
      if (
        !crossfadeTriggeredRef.current && 
        audio.duration > 0 && 
        timeRemaining <= mixLeadRef.current && 
        timeRemaining > 0
      ) {
        crossfadeTriggeredRef.current = true;
        playNextRef.current(true);
      }
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
    };
  }, [audioVersion]);

  // Handle song ended - lock preview songs after they finish
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleEnded = () => {
      // The old record running out under a mix is the mix working.
      if (isCrossfadingRef.current) return;
      const waitingNext = nextAtEndRef.current;
      if (waitingNext) {
        void forceSetSongRef.current(waitingNext, { shouldPlay: true });
        return;
      }
      // Only trigger next song if crossfade wasn't already started
      if (!crossfadeTriggeredRef.current) {
        playNextRef.current(true);
      }
      crossfadeTriggeredRef.current = false;
    };

    audio.addEventListener('ended', handleEnded);
    return () => {
      audio.removeEventListener('ended', handleEnded);
    };
  }, [audioVersion]);

  // Land a change under way right now, so a tap during a long mix acts on the record
  // coming in instead of being ignored.
  const landMix = useCallback(() => {
    if (!isCrossfadingRef.current) return;
    if (finishMixRef.current) {
      finishMixRef.current();
      return;
    }
    // Still loading: call it off, the record playing stays.
    mixIdRef.current += 1;
    loadingSongIdRef.current = null;
    nextAudioRef.current?.pause();
    isCrossfadingRef.current = false;
    crossfadeTriggeredRef.current = false;
    setIsCrossfading(false);
  }, []);

  // Crossfade transition function. `planned` plays DJ $huffle's move; a tap gets the short fade.
  const crossfadeToSong = useCallback(async (song: Song, planned = false) => {
    if (isCrossfadingRef.current && loadingSongIdRef.current === song.id) {
      if (!planned) hurryMixRef.current = true;
      return;
    }
    landMix();
    if (!audioRef.current || !nextAudioRef.current) return;

    const mixId = ++mixIdRef.current;
    finishMixRef.current = null;
    loadingSongIdRef.current = song.id;
    loadingRef.current = { song, since: Date.now(), planned };
    nextAtEndRef.current = null;
    hurryMixRef.current = !planned;
    isCrossfadingRef.current = true;
    setIsCrossfading(true);
    const fromId = currentSongRef.current?.id;
    const currentAudio = audioRef.current;
    const nextAudio = nextAudioRef.current;
    
    // Set up next track
    nextAudio.pause();
    nextAudio.currentTime = 0;
    nextAudio.src = trackSrc(song.audioUrl);
    nextAudio.muted = false;
    nextAudio.volume = 0;
    nextAudio.load();

    try {
      await nextAudio.play();
    } catch (err) {
      if (mixId !== mixIdRef.current) return;
      loadingSongIdRef.current = null;
      if (isRoomModeRef.current && (err as Error | null)?.name !== 'NotAllowedError') {
        // The network, not the browser. Keep the record playing; the Room tries again in a second.
        isCrossfadingRef.current = false;
        setIsCrossfading(false);
        return;
      }
      if ((err as Error | null)?.name !== 'NotAllowedError') {
        isCrossfadingRef.current = false;
        setIsCrossfading(false);
        // Let the record playing run out first when nobody asked to leave it.
        if (planned && !currentAudio.ended && !currentAudio.error) nextAtEndRef.current = song;
        else void forceSetSongRef.current(song, { shouldPlay: true });
        return;
      }
      try {
        currentAudio.src = trackSrc(song.audioUrl);
        currentAudio.muted = false;
        pendingSeekRef.current = null;
        currentAudio.currentTime = 0;
        currentAudio.volume = volumeRef.current;
        await currentAudio.play();
        setCurrentSong(song);
        isCrossfadingRef.current = false;
        setIsCrossfading(false);
        setIsPlaying(true);
        setAudioVersion(v => v + 1);
      } catch {
        isCrossfadingRef.current = false;
        setIsCrossfading(false);
        setIsPlaying(false);
      }
      return;
    }
    
    if (mixId !== mixIdRef.current) return;
    loadingSongIdRef.current = null;

    // A DJ move planned for this change (DJ $huffle's set, or the Room's schedule), else the short fade.
    const plan = hurryMixRef.current ? null : plannedMix(fromId, song.id);
    const mixMs = plan ? Math.max(300, plan.seconds * 1000) : crossfadeDuration;
    const shape = plan?.move ?? 'fade';

    // Update state immediately for UI
    pendingSeekRef.current = null;
    setCurrentSong(song);
    setIsPlaying(true);
    setCurrentTime(0);
    
    // Timed by the clock, not by counting ticks: a phone in a pocket slows timers right down,
    // and a counted mix would drag on for minutes.
    const startedAt = performance.now();
    const fadeInterval = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - startedAt) / mixMs);
      const targetVolume = volumeRef.current;

      // The move's shape: how loud each record is at this point of the mix
      const g = moveGains(shape, progress);
      currentAudio.volume = Math.max(0, Math.min(1, targetVolume * g.out));
      nextAudio.volume = Math.max(0, Math.min(1, targetVolume * g.in));

      if (progress >= 1) finishMixRef.current?.();
    }, mixMs > 5000 ? 100 : 50);

    finishMixRef.current = () => {
      window.clearInterval(fadeInterval);
      finishMixRef.current = null;

      currentAudio.pause();
      currentAudio.src = '';
      nextAudio.volume = volumeRef.current;

      // Swap refs — next audio becomes current
      audioRef.current = nextAudio;
      nextAudioRef.current = currentAudio;
      roomHealthRef.current = { ...roomHealthRef.current, heardAt: Date.now(), tries: 0 };

      if (Number.isFinite(nextAudio.duration)) setDuration(nextAudio.duration);
      setCurrentTime(nextAudio.currentTime);
      crossfadeTriggeredRef.current = false;
      isCrossfadingRef.current = false;
      setIsCrossfading(false);
      setAudioVersion(v => v + 1);
    };
  }, [crossfadeDuration, landMix]);

  const forceSetSong = useCallback(async (
    song: Song,
    options?: { startTime?: number; shouldPlay?: boolean; live?: boolean }
  ) => {
    landMix();
    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio();
      audio.preload = 'auto';
      audio.volume = volumeRef.current;
      audioRef.current = audio;
      setAudioVersion(v => v + 1);
    }

    const startTime =
      typeof options?.startTime === 'number' && Number.isFinite(options.startTime) && options.startTime > 0
        ? options.startTime
        : 0;
    const loadId = ++loadIdRef.current;
    nextAtEndRef.current = null;
    roomHealthRef.current.reloadedAt = Date.now();
    const askedAt = performance.now();
    const isStale = () => loadId !== loadIdRef.current || audioRef.current !== audio;

    setCurrentSong(song);
    setCurrentTime(startTime);
    pendingSeekRef.current = startTime > 0 ? startTime : null;
    // Silent until it is at its place, so the opening of the song is never heard by mistake.
    audio.muted = startTime > 0;
    audio.src = trackSrc(song.audioUrl);
    audio.volume = volumeRef.current;
    setAudioVersion(v => v + 1);

    const seekWhenReady = () => {
      if (startTime <= 0) return;
      // `live` keeps up with a moving Room for as long as the load took.
      const wantedNow = () => startTime + (options?.live ? (performance.now() - askedAt) / 1000 : 0);
      let caughtUp = false;
      const arrived = () => {
        audio.removeEventListener('seeked', arrived);
        if (isStale()) return;
        // The sound itself was slow to come: catch up once more, still silent.
        if (options?.live && !caughtUp && wantedNow() - audio.currentTime > 4) {
          caughtUp = true;
          applySeek();
          return;
        }
        pendingSeekRef.current = null;
        audio.muted = false;
      };
      const applySeek = () => {
        const wanted = wantedNow();
        const target = Math.max(0, Math.min(wanted, Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.25) : wanted));
        audio.addEventListener('seeked', arrived);
        try {
          audio.currentTime = target;
          pendingSeekRef.current = target;
          setCurrentTime(target);
        } catch {
          arrived();
        }
        // A browser that never says it arrived must not leave the listener in silence.
        const check = window.setInterval(() => {
          if (!isStale() && pendingSeekRef.current !== null && audio.readyState < 3) return;
          window.clearInterval(check);
          if (!isStale() && pendingSeekRef.current !== null) arrived();
        }, 3000);
      };
      // However long the network takes: giving up here is what used to play the song from the top.
      const onLoaded = () => {
        audio.removeEventListener('loadedmetadata', onLoaded);
        if (!isStale()) applySeek();
      };
      audio.addEventListener('loadedmetadata', onLoaded);
    };

    try {
      audio.load();
    } catch {
      void 0;
    }

    if (options?.shouldPlay === false) {
      seekWhenReady();
      audio.pause();
      nextAudioRef.current?.pause();
      setIsPlaying(false);
      return true;
    }

    /*
     * play() must be the first thing that happens after the tap, with no await
     * in front of it.
     *
     * This used to wait for 'loadedmetadata' before playing, so it could seek to
     * the room's current position first. That wait is a network round trip, and
     * a browser only honours play() while the user's gesture is still live. By
     * the time the metadata landed the gesture was spent, play() rejected with
     * NotAllowedError, and the Room decided autoplay was blocked and showed
     * "Tap once to start" again. Every tap took the same path and failed the
     * same way, which is why the button never worked, no matter how many times
     * it was pressed.
     *
     * So: start muted, then seek, then let it be heard.
     */
    try {
      const started = audio.play();
      seekWhenReady();
      await started;
      if (!isStale()) setIsPlaying(true);
      return true;
    } catch (err) {
      if (isStale()) return true; // A newer load has the player.
      if (!audio.paused && (err as Error | null)?.name !== 'NotAllowedError') {
        // The network, not the browser: still playing as far as the listener is concerned.
        // syncRoom (in the Room) or keepPlaying (everywhere else) tries until the music is back.
        setIsPlaying(true);
        return true;
      }
      if ((err as Error | null)?.name === 'AbortError') {
        // Paused while it was loading. Its place in the song is kept for the next tap.
        setIsPlaying(false);
        return false;
      }
      audio.muted = false;
      pendingSeekRef.current = null;
      setIsPlaying(false);
      return false;
    }
  }, [landMix]);

  useEffect(() => {
    forceSetSongRef.current = forceSetSong;
  }, [forceSetSong]);

  // Outside the Room: once a second, make sure a network drop never ends the music. The song
  // carries on from the exact place it stopped, however long that took.
  const keepPlayingRef = useRef<() => void>(() => {});
  // Times the song's own server answered while the song still would not play: a broken file, not the line.
  const answeredRef = useRef(0);
  const keepPlaying = useCallback(() => {
    if (isRoomModeRef.current || !isPlayingRef.current) return;
    const audio = audioRef.current;
    const song = currentSongRef.current;
    if (!audio || !song) return;
    const health = roomHealthRef.current;

    const loading = loadingRef.current;
    if (isCrossfadingRef.current) {
      if (loadingSongIdRef.current === null || !loading) return; // The mix is under way.
      // The next record hangs. Bring it in on its own once there is nothing left to hear, or
      // when somebody asked for it and has waited.
      if (audio.ended || audio.error || (!loading.planned && Date.now() - loading.since > 6000)) {
        void forceSetSong(loading.song, { shouldPlay: true });
      }
      return;
    }

    if (audio.paused || audio.ended) return;
    if (!audio.error && audio.readyState >= 3) {
      health.tries = 0;
      answeredRef.current = 0;
      copyPlaying(audio, song.audioUrl);
      return;
    }
    if (canPlayCopy(audio, song.audioUrl)) {
      void forceSetSong(song, { shouldPlay: true, startTime: pendingSeekRef.current ?? audio.currentTime });
      return;
    }
    void takeSavedCopy(song.audioUrl);
    // Leave a slow line to it, and reload only one that has gone quiet.
    const now = Date.now();
    const wait = audio.error ? Math.min(1000 * 2 ** health.tries, 10_000) : 8000;
    if (navigator.onLine === false || now - Math.max(health.heardAt, health.reloadedAt) < wait) return;

    if (audio.error) {
      if (answeredRef.current >= 3) {
        answeredRef.current = 0;
        health.tries = 0;
        audio.pause();
        setIsPlaying(false);
        toast.error('This song could not load. Try another one.');
        return;
      }
      const control = new AbortController();
      const askedFor = song.id;
      fetch(song.audioUrl, { mode: 'no-cors', cache: 'no-store', headers: { Range: 'bytes=0-1' }, signal: control.signal })
        .then(() => {
          if (currentSongRef.current?.id === askedFor) answeredRef.current += 1;
          control.abort();
        })
        .catch(() => undefined);
    }
    health.tries += 1;
    void forceSetSong(song, { shouldPlay: true, startTime: pendingSeekRef.current ?? audio.currentTime });
  }, [forceSetSong]);

  useEffect(() => {
    keepPlayingRef.current = keepPlaying;
  }, [keepPlaying]);

  useEffect(() => {
    answeredRef.current = 0;
    roomHealthRef.current.tries = 0;
  }, [currentSong?.id]);

  useEffect(() => {
    if (isRoomMode || !isPlaying) return;
    const timer = window.setInterval(() => keepPlayingRef.current(), 1000);
    return () => window.clearInterval(timer);
  }, [isRoomMode, isPlaying]);

  // Start the record again from where it is, loading it afresh when the network lost it.
  const resume = useCallback(() => {
    const audio = audioRef.current;
    const song = currentSongRef.current;
    if (!audio) return;
    if (song && (audio.error || (audio.readyState === 0 && pendingSeekRef.current !== null))) {
      void forceSetSong(song, { shouldPlay: true, startTime: pendingSeekRef.current ?? audio.currentTime });
      return;
    }
    const started = audio.play();
    setIsPlaying(true);
    started.catch((err: Error | null) => {
      // A line that is down is keepPlaying's to mend; only a pause or a refusal stops it here.
      if (audio.paused || err?.name === 'NotAllowedError') setIsPlaying(false);
    });
  }, [forceSetSong]);

  // Signs of life from the network, read once a second by syncRoom and keepPlaying.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onProgress = () => { roomHealthRef.current.heardAt = Date.now(); };
    // Back online: try again now, not at the end of a long wait.
    const onOnline = () => {
      roomHealthRef.current = { ...roomHealthRef.current, tries: 0, heardAt: 0, reloadedAt: 0 };
      keepPlayingRef.current();
    };
    // Run dry: if the song is on the device, go to that copy this instant.
    const onWaiting = () => keepPlayingRef.current();
    audio.addEventListener('progress', onProgress);
    audio.addEventListener('waiting', onWaiting);
    window.addEventListener('online', onOnline);
    return () => {
      audio.removeEventListener('progress', onProgress);
      audio.removeEventListener('waiting', onWaiting);
      window.removeEventListener('online', onOnline);
    };
  }, [audioVersion]);

  const playSong = useCallback((song: Song, options?: { userAddress?: string; hasOwnership?: boolean; force?: boolean; startTime?: number }) => {
    if (isRoomModeRef.current && !options?.force) return;
    // A record played on its own, outside any queue, walks the whole live
    // catalogue from there instead of dropping back into the founding list.
    if (!isRoomModeRef.current) {
      setQueue((prev) => {
        if (prev.some((s) => s.id === song.id)) return prev;
        const pool = liveSongs();
        return pool.some((s) => s.id === song.id) ? pool : [...prev, song];
      });
    }
    if (audioRef.current) {
      if (typeof options?.startTime === 'number' && options.startTime > 0) {
        // A specific playback position was requested (e.g. seeking a feed
        // card to the moment a song was pulsed) — crossfade doesn't support
        // seeking, so jump straight in via forceSetSong instead.
        void forceSetSong(song, { shouldPlay: true, startTime: options.startTime });
      } else if (isPlayingRef.current && currentSongRef.current) {
        crossfadeToSong(song);
      } else {
        void forceSetSong(song, { shouldPlay: true });
      }
    }
  }, [crossfadeToSong, forceSetSong]);

  const togglePlay = useCallback(() => {
    // Mid change the music is on, even if the old record has just run out: the tap means pause.
    const midChange = isCrossfadingRef.current;
    landMix();
    if (audioRef.current) {
      if (audioRef.current.paused && !midChange) {
        resume();
      } else {
        audioRef.current.pause();
        nextAudioRef.current?.pause();
        setIsPlaying(false);
      }
    }
  }, [landMix, resume]);

  const pause = useCallback(() => {
    landMix();
    if (audioRef.current) {
      audioRef.current.pause();
      nextAudioRef.current?.pause();
      setIsPlaying(false);
    }
  }, [landMix]);

  const stop = useCallback(() => {
    landMix();
    if (isRoomModeRef.current) {
      roomRestoreRef.current = null;
      setIsRoomMode(false);
      setIsRoomHidden(false);
    }
    audioRef.current?.pause();
    nextAudioRef.current?.pause();
    setIsCrossfading(false);
    crossfadeTriggeredRef.current = false;
    setCurrentSong(null);
    setIsPlaying(false);
    setCurrentTime(0);
  }, [landMix]);

  const play = useCallback(() => {
    if (audioRef.current && currentSong) resume();
  }, [currentSong, resume]);

  const seekTo = useCallback((time: number) => {
    if (isRoomModeRef.current) return;
    landMix();
    const audio = audioRef.current;
    const song = currentSongRef.current;
    if (!audio) return;
    if (nextAtEndRef.current) {
      nextAtEndRef.current = null;
      crossfadeTriggeredRef.current = false;
    }
    if (song && (audio.error || pendingSeekRef.current !== null)) {
      // Still on its way to another place, or lost to the network: load it at the new one.
      void forceSetSong(song, { shouldPlay: isPlayingRef.current, startTime: time });
      return;
    }
    audio.currentTime = time;
    setCurrentTime(time);
  }, [forceSetSong, landMix]);

  const setVolume = useCallback((newVolume: number) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(newVolume) ? newVolume : DEFAULT_VOLUME));
    if (clamped > 0) lastAudibleVolumeRef.current = clamped;
    volumeRef.current = clamped;
    setVolumeState(clamped);
    writeStoredVolume(clamped);
    if (!isCrossfading) {
      if (audioRef.current) audioRef.current.volume = clamped;
    }
  }, [isCrossfading]);

  // A Room sound (someone joined, a message, a reaction) plays over the music.
  // The music dips under it and comes straight back, the way a DJ talks over a
  // record. It never changes the volume you set, only the element for a moment,
  // and it stands aside during a crossfade, which owns the element then.
  const duckTimerRef = useRef<number | null>(null);
  const duckFor = useCallback((depth: number, holdMs: number) => {
    const audio = audioRef.current;
    if (!audio || audio.paused || isCrossfadingRef.current || volumeRef.current <= 0) return;
    if (duckTimerRef.current) window.clearInterval(duckTimerRef.current);
    const floor = Math.max(0, Math.min(1, depth));
    // A second sound while the first is still dipped starts from where it is.
    const from = Math.min(1, audio.volume / volumeRef.current);
    const startedAt = performance.now();
    const attack = 90;
    const release = 520;
    const finish = () => {
      if (duckTimerRef.current) window.clearInterval(duckTimerRef.current);
      duckTimerRef.current = null;
    };
    duckTimerRef.current = window.setInterval(() => {
      const el = audioRef.current;
      if (!el || isCrossfadingRef.current) {
        finish();
        return;
      }
      const t = performance.now() - startedAt;
      let level = 1;
      if (t < attack) level = from + (floor - from) * (t / attack);
      else if (t < attack + holdMs) level = floor;
      else if (t < attack + holdMs + release) level = floor + (1 - floor) * ((t - attack - holdMs) / release);
      else finish();
      el.volume = Math.max(0, Math.min(1, volumeRef.current * level));
    }, 30);
  }, []);

  useEffect(() => () => {
    if (duckTimerRef.current) window.clearInterval(duckTimerRef.current);
  }, []);

  // Global keyboard shortcuts: Space toggles play, ArrowLeft/ArrowRight seek
  // ten seconds, M mutes. Nothing fires while you are typing, while a dialog
  // is open, or with a modifier held (so browser shortcuts keep working).
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.closest !== 'function') return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      return Boolean(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
    };

    // Space and the arrows already mean something on a focused control: Space
    // presses a button, the arrows move a slider or a listbox. A keyboard user
    // on the Follow button expects Follow, not the player.
    const isControlTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.closest !== 'function') return false;
      return Boolean(
        el.closest('button, a[href], [role="button"], [role="slider"], [role="option"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], summary'),
      );
    };

    const isDialogOpen = () =>
      Boolean(
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]',
        ),
      );

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (isDialogOpen()) return;
      const audio = audioRef.current;
      if (!audio || !currentSongRef.current) return;

      const key = event.key;
      if ((key === ' ' || key === 'Spacebar' || key === 'ArrowLeft' || key === 'ArrowRight') && isControlTarget(event.target)) return;
      if (key === ' ' || key === 'Spacebar') {
        event.preventDefault();
        if (isRoomModeRef.current) return;
        togglePlay();
        return;
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        if (isRoomModeRef.current) return;
        event.preventDefault();
        landMix();
        const el = audioRef.current ?? audio;
        const duration = Number.isFinite(el.duration) ? el.duration : 0;
        const delta = key === 'ArrowLeft' ? -10 : 10;
        const from = pendingSeekRef.current ?? el.currentTime;
        seekTo(Math.max(0, duration > 0 ? Math.min(duration, from + delta) : from + delta));
        return;
      }
      if (key === 'm' || key === 'M') {
        event.preventDefault();
        setVolume(volumeRef.current === 0 ? lastAudibleVolumeRef.current : 0);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [landMix, seekTo, setVolume, togglePlay]);

  const fadeVolume = useCallback((from: number, to: number, durationMs: number) => {
    const audio = audioRef.current;
    if (!audio) return Promise.resolve();
    const clampedFrom = Math.max(0, Math.min(1, from));
    const clampedTo = Math.max(0, Math.min(1, to));
    const steps = 12;
    const stepDuration = durationMs / steps;
    let step = 0;
    audio.volume = clampedFrom;
    return new Promise<void>((resolve) => {
      const interval = window.setInterval(() => {
        step += 1;
        const progress = step / steps;
        const v = clampedFrom + (clampedTo - clampedFrom) * progress;
        audio.volume = Math.max(0, Math.min(1, v));
        if (step >= steps) {
          window.clearInterval(interval);
          resolve();
        }
      }, stepDuration);
    });
  }, []);

  // `auto`: the record ran to its end, so DJ $huffle's planned move plays. A tap on Next does not wait for it.
  const advanceToNext = useCallback((auto = false) => {
    if (isRoomMode) {
      // In the Room the schedule decides. The next song starts when it is due
      // (a crossfade begins a few seconds early), never because this device's
      // copy of a song ran out first. Looping back or skipping ahead is how
      // listeners used to drift apart and hear songs twice.
      const upcoming = roomNextRef.current;
      if (!upcoming || upcoming.song.id === currentSong?.id || upcoming.startsAtMs - Date.now() > 4000) return;
      if (isPlaying) crossfadeToSong(upcoming.song, true);
      else playSong(upcoming.song, { force: true });
      return;
    }

    if (!currentSong || queue.length === 0) return;

    if (repeatMode === 'one') {
      if (isPlaying) crossfadeToSong(currentSong);
      else playSong(currentSong, { force: true });
      return;
    }

    const currentIndex = queue.findIndex(s => s.id === currentSong.id);
    let nextIndex: number;

    if (shuffleMode) {
      nextIndex = pickShuffled(currentSong, queue, shufflePickRef);
    } else if (currentIndex === queue.length - 1) {
      if (repeatMode === 'all') {
        nextIndex = 0;
      } else if (!isRoomMode) {
        const additions = pickAutoplayContinuation(queue, playHistoryRef.current);
        if (additions.length > 0) {
          setQueue(prev => [...prev, ...additions]);
          const nextSong = additions[0];
          if (isPlaying) crossfadeToSong(nextSong);
          else playSong(nextSong, { force: isRoomMode });
          return;
        }
        nextIndex = currentIndex;
      } else {
        nextIndex = currentIndex;
      }
    } else {
      nextIndex = currentIndex + 1;
    }

    const nextSong = queue[nextIndex];
    if (isPlaying) crossfadeToSong(nextSong, auto);
    else playSong(nextSong, { force: isRoomMode });
  }, [currentSong, queue, repeatMode, shuffleMode, isPlaying, crossfadeToSong, playSong, isRoomMode]);

  // Once somebody has settled into a record and all of it is here, bring the next one too, so a
  // drop at the change is never heard. A song skipped early costs nobody data, and on data saver
  // it waits for the last minute.
  const wantsNext = isPlaying && duration > 0 && currentTime > (savingData() ? duration - 60 : Math.min(30, duration / 2));
  useEffect(() => {
    // Only this record's copy is kept from the ones before it.
    if (!isRoomMode && currentSong) keepOnlyAhead([currentSong.audioUrl], [audioRef.current?.src ?? '', nextAudioRef.current?.src ?? '']);
  }, [currentSong, isRoomMode]);
  useEffect(() => {
    if (isRoomMode || !wantsNext || !currentSong || repeatMode === 'one') return;
    const fetchNext = () => {
      const audio = audioRef.current;
      if (!audio || isCrossfadingRef.current || !(isAllHere(audio) || hasCopy(currentSong.audioUrl))) return;
      const i = queue.findIndex((s) => s.id === currentSong.id);
      const index = shuffleMode ? pickShuffled(currentSong, queue, shufflePickRef) : i + 1 < queue.length ? i + 1 : repeatMode === 'all' ? 0 : -1;
      const next = queue[index];
      if (!next || next.id === currentSong.id) return;
      keepOnlyAhead([currentSong.audioUrl, next.audioUrl], [audio.src, nextAudioRef.current?.src ?? '']);
      downloadAhead(next.audioUrl);
    };
    fetchNext();
    const timer = window.setInterval(fetchNext, 2000);
    return () => window.clearInterval(timer);
  }, [currentSong, isRoomMode, queue, repeatMode, shuffleMode, wantsNext]);

  // A planned move out of this record starts as early as the move is long.
  useEffect(() => {
    let lead = crossfadeThreshold;
    if (!isRoomMode && currentSong && !shuffleMode && repeatMode !== 'one') {
      const i = queue.findIndex((s) => s.id === currentSong.id);
      const plan = i >= 0 && queue[i + 1] ? plannedMix(currentSong.id, queue[i + 1].id) : null;
      if (plan) lead = Math.max(0.8, plan.seconds);
    }
    mixLeadRef.current = lead;
  }, [currentSong, queue, shuffleMode, repeatMode, isRoomMode]);

  useEffect(() => {
    playNextRef.current = advanceToNext;
  }, [advanceToNext]);

  const advanceToPrevious = useCallback(() => {
    if (isRoomMode) return;
    if (currentSong && queue.length > 0) {
      const currentIndex = queue.findIndex(s => s.id === currentSong.id);
      const prevIndex = currentIndex === 0 ? queue.length - 1 : currentIndex - 1;
      const prevSong = queue[prevIndex];
      
      if (isPlaying) {
        crossfadeToSong(prevSong);
      } else {
        playSong(prevSong, { force: isRoomMode });
      }
    }
  }, [currentSong, queue, isPlaying, crossfadeToSong, playSong, isRoomMode]);

  const playNext = useCallback(() => {
    advanceToNext();
  }, [advanceToNext]);

  const playPrevious = useCallback(() => {
    advanceToPrevious();
  }, [advanceToPrevious]);

  const addToQueue = useCallback((song: Song) => {
    setQueue(prev => [...prev, song]);
  }, []);

  const playQueue = useCallback((songs: Song[], options?: { startIndex?: number; keepOrder?: boolean }) => {
    if (songs.length === 0) return;
    if (options?.keepOrder) setShuffleMode(false);
    const startIndex = typeof options?.startIndex === 'number' && Number.isFinite(options.startIndex)
      ? Math.max(0, Math.min(songs.length - 1, Math.floor(options.startIndex)))
      : 0;
    setQueue(songs);
    setIsCrossfading(false);
    crossfadeTriggeredRef.current = false;
    const nextSong = songs[startIndex];
    if (isPlaying && currentSong) {
      crossfadeToSong(nextSong);
    } else {
      void forceSetSong(nextSong, { shouldPlay: true });
    }
  }, [crossfadeToSong, currentSong, forceSetSong, isPlaying]);

  const jumpToIndex = useCallback((index: number) => {
    if (isRoomMode) return;
    const song = queue[index];
    if (!song) return;
    if (isPlaying) {
      crossfadeToSong(song);
    } else {
      playSong(song, { force: isRoomMode });
    }
  }, [queue, isPlaying, isRoomMode, crossfadeToSong, playSong]);

  const removeFromQueue = useCallback((index: number) => {
    setQueue(prev => {
      if (index < 0 || index >= prev.length) return prev;
      const removedSong = prev[index];
      const next = prev.filter((_, i) => i !== index);

      if (currentSong && removedSong.id === currentSong.id) {
        if (next.length === 0) {
          landMix();
          audioRef.current?.pause();
          nextAudioRef.current?.pause();
          setCurrentSong(null);
          setIsPlaying(false);
          setCurrentTime(0);
        } else {
          const nextIndex = Math.min(index, next.length - 1);
          const nextSong = next[nextIndex];
          if (isPlaying) {
            crossfadeToSong(nextSong);
          } else {
            void forceSetSong(nextSong, { shouldPlay: false });
          }
        }
      }

      return next;
    });
  }, [currentSong, isPlaying, crossfadeToSong, forceSetSong, landMix]);

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    setQueue(prev => {
      if (
        fromIndex < 0 || fromIndex >= prev.length ||
        toIndex < 0 || toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const enterRoomMode = useCallback(async (playlist: Song[], options?: { startIndex?: number; startTime?: number }) => {
    if (playlist.length === 0) return false;

    if (!roomRestoreRef.current) {
      roomRestoreRef.current = {
        queue: queueRef.current,
        currentSong: currentSongRef.current,
        isPlaying: isPlayingRef.current,
        currentTime: currentTimeRef.current,
      };
    }

    setIsRoomHidden(false);
    setIsRoomMode(true);
    isRoomModeRef.current = true;
    roomPlayIdRef.current = null;
    roomHealthRef.current = { heardAt: 0, reloadedAt: Date.now(), tries: 0, rejoining: false };
    setQueue(playlist);
    setIsCrossfading(false);
    crossfadeTriggeredRef.current = false;

    const startIndex = typeof options?.startIndex === 'number' && Number.isFinite(options.startIndex)
      ? Math.max(0, Math.min(playlist.length - 1, Math.floor(options.startIndex)))
      : 0;

    const startTime = typeof options?.startTime === 'number' && Number.isFinite(options.startTime) && options.startTime > 0
      ? options.startTime
      : 0;

    return forceSetSong(playlist[startIndex], { shouldPlay: true, startTime, live: true });
  }, [forceSetSong]);

  const syncRoom = useCallback(({ playId, song, position, next, nextStartsAtMs }: RoomSyncTarget) => {
    if (!isRoomModeRef.current) return;
    roomNextRef.current = next && nextStartsAtMs !== null ? { song: next, startsAtMs: nextStartsAtMs } : null;
    const lineUp = next ? [song, next] : [song];
    setQueue((prev) => (prev.length === lineUp.length && prev.every((s, i) => s.id === lineUp[i].id) ? prev : lineUp));

    const audio = audioRef.current;
    const playing = currentSongRef.current;

    // Have the next record here in full before it is due, once the one playing has all it needs.
    const held = [audio?.src ?? '', nextAudioRef.current?.src ?? ''];
    keepOnlyAhead(next ? [song.audioUrl, next.audioUrl] : [song.audioUrl], held);
    if (next && nextStartsAtMs !== null) {
      const hasAll = !!audio && Number.isFinite(audio.duration) && (isAllHere(audio) || hasCopy(song.audioUrl));
      if (hasAll || nextStartsAtMs - Date.now() < 90_000) downloadAhead(next.audioUrl);
    }

    if (isCrossfadingRef.current) {
      // A next record that will not load is called off, and joined where the Room is.
      const stuck = loadingSongIdRef.current !== null && playing?.id !== song.id && position > 8;
      if (!stuck) return;
      landMix();
    }

    if (!playing || playing.id !== song.id) {
      roomPlayIdRef.current = playId;
      roomHealthRef.current = { heardAt: 0, reloadedAt: Date.now(), tries: 0, rejoining: false };
      // The room has moved on. Right at the start of a song, fade into it the
      // way a song change always sounds; later than that, join it where it is.
      if (isPlayingRef.current && position < 5) crossfadeToSong(song, true);
      else void forceSetSong(song, { shouldPlay: isPlayingRef.current, startTime: position, live: true });
      return;
    }

    if (!audio || audio.paused || audio.ended) return;
    if (Number.isFinite(audio.duration) && position >= audio.duration - 1) return;

    // After a drop the song carries on from the exact place it stopped: nothing heard twice,
    // nothing skipped. The listener is back with the Room at the next song. Only a long drop
    // (or a rewind, which is a new play of the same song) moves them straight to the Room.
    const newPlay = roomPlayIdRef.current !== null && roomPlayIdRef.current !== playId;
    roomPlayIdRef.current = playId;
    const at = pendingSeekRef.current ?? audio.currentTime;
    const rejoin = Math.abs(at - position) > (newPlay ? 6 : ROOM_REJOIN_SECONDS);

    const health = roomHealthRef.current;
    if (audio.error || audio.readyState < 3) {
      // No sound coming. Leave a slow line to it, and reload only one that has gone quiet.
      const now = Date.now();
      const quietFor = now - Math.max(health.heardAt, health.reloadedAt);
      const wait = audio.error ? Math.min(1000 * 2 ** health.tries, 10_000) : 8000;
      const copy = canPlayCopy(audio, song.audioUrl);
      if (copy || (navigator.onLine !== false && quietFor >= wait)) {
        health.reloadedAt = now;
        health.tries += 1;
        // Once a long drop has sent them back to the Room, every try after it goes there too.
        health.rejoining = health.rejoining || rejoin;
        void forceSetSong(song, { shouldPlay: true, startTime: health.rejoining ? position : at, live: health.rejoining });
        return;
      }
    } else {
      health.tries = 0;
      if (pendingSeekRef.current === null) health.rejoining = false;
      copyPlaying(audio, song.audioUrl);
    }

    if (rejoin && pendingSeekRef.current === null && !audio.error && audio.readyState >= 1) {
      const arrived = () => {
        audio.removeEventListener('seeked', arrived);
        audio.muted = false;
      };
      audio.muted = true;
      audio.addEventListener('seeked', arrived);
      audio.currentTime = position;
      setCurrentTime(position);
    }
  }, [crossfadeToSong, forceSetSong, landMix]);

  const exitRoomMode = useCallback(async () => {
    landMix();
    const previousVolume = volumeRef.current;
    const audio = audioRef.current;
    if (audio && !audio.paused && previousVolume > 0) {
      await fadeVolume(audio.volume, 0, 220);
    }

    setIsRoomMode(false);
    setIsRoomHidden(false);
    const snapshot = roomRestoreRef.current;
    roomRestoreRef.current = null;

    if (!snapshot) {
      // Nothing to go back to: the Room's song stops with the Room.
      audioRef.current?.pause();
      nextAudioRef.current?.pause();
      setCurrentSong(null);
      setIsPlaying(false);
      setCurrentTime(0);
      if (audio) {
        audio.volume = previousVolume;
      }
      return;
    }

    setQueue(snapshot.queue);
    setIsCrossfading(false);
    crossfadeTriggeredRef.current = false;

    if (!snapshot.currentSong) {
      audioRef.current?.pause();
      nextAudioRef.current?.pause();
      setCurrentSong(null);
      setIsPlaying(false);
      setCurrentTime(0);
      if (audioRef.current) {
        audioRef.current.volume = previousVolume;
      }
      return;
    }

    await forceSetSong(snapshot.currentSong, {
      shouldPlay: false,
      startTime: snapshot.currentTime,
    });

    const restoredAudio = audioRef.current;
    if (!restoredAudio) return;

    if (!snapshot.isPlaying) {
      restoredAudio.pause();
      restoredAudio.volume = previousVolume;
      setIsPlaying(false);
      return;
    }

    restoredAudio.volume = 0;
    try {
      await restoredAudio.play();
      setIsPlaying(true);
      await fadeVolume(0, previousVolume, 220);
    } catch {
      restoredAudio.volume = previousVolume;
      setIsPlaying(false);
    }
  }, [fadeVolume, forceSetSong, landMix]);

  const hideRoom = useCallback(() => {
    if (!isRoomModeRef.current) return;
    setIsRoomHidden(true);
    try {
      localStorage.setItem('room_hidden', 'true');
    } catch {
      void 0;
    }
  }, []);

  const showRoom = useCallback(() => {
    setIsRoomHidden(false);
    try {
      localStorage.removeItem('room_hidden');
    } catch {
      void 0;
    }
  }, []);

  // Memoize context values to prevent unnecessary re-renders
  const stateValue = useMemo(() => ({
    currentSong,
    isPlaying,
    queue,
    isRoomMode,
    isRoomHidden,
  }), [currentSong, isPlaying, isRoomMode, isRoomHidden, queue]);

  const timeValue = useMemo(() => ({
    currentTime,
    duration,
  }), [currentTime, duration]);

  const toggleShuffle = useCallback(() => {
    setShuffleMode(prev => !prev);
  }, []);

  const actionsValue = useMemo(() => ({
    playSong,
    togglePlay,
    pause,
    play,
    seekTo,
    setVolume,
    playNext,
    playPrevious,
    addToQueue,
    playQueue,
    jumpToIndex,
    removeFromQueue,
    reorderQueue,
    volume,
    repeatMode,
    setRepeatMode,
    shuffleMode,
    toggleShuffle,
    enterRoomMode,
    syncRoom,
    exitRoomMode,
    hideRoom,
    showRoom,
    stop,
    duckFor,
  }), [addToQueue, duckFor, enterRoomMode, syncRoom, exitRoomMode, hideRoom, showRoom, stop, jumpToIndex, pause, play, playNext, playPrevious, playQueue, playSong, removeFromQueue, reorderQueue, repeatMode, seekTo, setRepeatMode, setVolume, shuffleMode, togglePlay, toggleShuffle, volume]);

  return (
    <PlayerStateCtx.Provider value={stateValue}>
      <PlayerTimeCtx.Provider value={timeValue}>
        <PlayerActionsCtx.Provider value={actionsValue}>
          {children}
        </PlayerActionsCtx.Provider>
      </PlayerTimeCtx.Provider>
    </PlayerStateCtx.Provider>
  );
}

// Hook for components that need player state (song, playing status)
export function usePlayerState() {
  const context = useContext(PlayerStateCtx);
  if (context === undefined) {
    throw new Error('usePlayerState must be used within a PlayerProvider');
  }
  return context;
}

// Safe hook that returns undefined if not in provider (for optional usage)
export function useSafePlayerState() {
  return useContext(PlayerStateCtx);
}

// Hook for components that need time updates (progress bar, time display)
export function usePlayerTime() {
  const context = useContext(PlayerTimeCtx);
  if (context === undefined) {
    throw new Error('usePlayerTime must be used within a PlayerProvider');
  }
  return context;
}

/** Time updates when there may be no player above: undefined rather than a throw. */
export function useSafePlayerTime() {
  return useContext(PlayerTimeCtx);
}

// Hook for components that need player actions
export function usePlayerActions() {
  const context = useContext(PlayerActionsCtx);
  if (context === undefined) {
    throw new Error('usePlayerActions must be used within a PlayerProvider');
  }
  return context;
}

// Combined hook for backwards compatibility
export function usePlayer() {
  const state = usePlayerState();
  const time = usePlayerTime();
  const actions = usePlayerActions();
  
  return {
    ...state,
    ...time,
    ...actions,
  };
}

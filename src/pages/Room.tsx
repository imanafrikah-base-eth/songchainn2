import { artistPath, songPath } from '@/lib/slugRoutes';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArtistName } from '@/components/ArtistName';
import { useNavigate } from 'react-router-dom';
import { Bell, BellOff, CheckCircle2, ChevronDown, Heart, HeartPulse, ListMusic, ListPlus, LogOut, Share2, HardDrive, Bot, SendHorizontal, SmilePlus, UserPlus, UserRound } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { usePlayerActions, usePlayerState } from '@/context/PlayerContext';
import { useLiveCatalog } from '@/hooks/useLiveCatalog';
import { RoomSkipButton } from '@/components/RoomSkipButton';
import { findArtist, liveArtists } from '@/lib/liveCatalog';
import { useAudienceInteractions } from '@/hooks/useAudienceInteractions';
import { useEngagement } from '@/context/EngagementContext';
import { useOfflineAudio } from '@/hooks/useOfflineAudio';
import type { Song } from '@/data/musicData';
import { useRoomSongs } from '@/hooks/useRoomSongs';
import { roomClock, roomEntriesAt, useRoomTimeline } from '@/hooks/useRoomTimeline';
import { useUserPoints } from '@/hooks/useUserPoints';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { AmbientBackground } from '@/components/AmbientBackground';
import { RoomPeople } from '@/components/room/RoomPeople';
import { RoomChatMessage } from '@/components/room/RoomChatMessage';
import { HdEmoji, isEmojiOnly, withHdEmoji } from '@/components/room/HdEmoji';
import { toast } from 'sonner';
import { announceRoomName, playRoomCue, sendRoomCue, setRoomSoundsOn, useRoomSoundsOn } from '@/lib/roomCues';
import { useProfilePictures } from '@/hooks/useProfilePictures';
import { askMosha, MOSHA_PFP } from '@/lib/mosha';
import { useRoomRequests, ROOM_REQUEST_MIN_POINTS } from '@/hooks/useRoomRequests';
import { RoomRequestSheet, Cover, type RoomLineEntry } from '@/components/room/RoomRequestSheet';

type RoomMessage = {
  id: string;
  user_id: string;
  room_name: string;
  content: string;
  message?: string;
  created_at: string;
  reply_to_message_id: string | null;
};

type RoomLiveUser = {
  user_id: string;
  room_name: string;
  joined_at?: string | null;
  last_seen_at?: string | null;
};

const TEXT_EMOJIS = ['🔥', '👀', '💯', '😂', '😍', '😤', '🤝', '🎧', '🚀', '🫡', '🙏', '⚡', '❤️', '👍', '😮', '😢', '🎉', '🙌', '😎', '👏'] as const;

/** The two buttons at either end of the Room's top bar. */
const ROOM_PILL =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 text-sm font-medium text-zinc-100 transition-colors hover:bg-white/10 active:bg-white/15';
/** The row of Room tools under it: icon over a short word on a phone, side by side on a computer. */
const ROOM_TOOL =
  'flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] disabled:opacity-40 sm:min-h-11 sm:flex-row sm:gap-2 sm:text-sm';
const CUSTOM_EMOJI_TOKENS = [':BASED:', ':LFB!:', ':MALAKAS:', ':TWEAKING:'] as const;
const STICKER_EMOJI_TOKENS = new Set([':MALAKAS:', ':TWEAKING:']);

const BASED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><defs><linearGradient id="b" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4cc9ff"/><stop offset="1" stop-color="#1b54ff"/></linearGradient></defs><path d="M36 6c7 10 18 18 18 30 0 11-8 21-18 21S18 47 18 36C18 24 29 16 36 6z" fill="url(#b)"/><path d="M36 18c4 7 10 11 10 19 0 6-4 11-10 11s-10-5-10-11c0-8 6-12 10-19z" fill="#bff2ff" opacity=".35"/><text x="36" y="58" text-anchor="middle" font-size="14" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto" font-weight="900" fill="#ffffff" stroke="#00206e" stroke-width="1.6" paint-order="stroke">BASED</text></svg>`;
const LFB_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#ff8a00"/></linearGradient></defs><path d="M36 7c7 10 18 18 18 30 0 11-8 21-18 21S18 48 18 37C18 25 29 17 36 7z" fill="url(#g)"/><path d="M36 19c4 7 10 11 10 19 0 6-4 11-10 11s-10-5-10-11c0-8 6-12 10-19z" fill="#fff3c6" opacity=".4"/><text x="36" y="58" text-anchor="middle" font-size="16" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto" font-weight="900" fill="#1b1400" stroke="#fff2c2" stroke-width="1.4" paint-order="stroke">LFB!</text></svg>`;
const MALAKAS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 96 72"><defs><linearGradient id="m1" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#00a3ff"/><stop offset="1" stop-color="#ffffff"/></linearGradient><linearGradient id="m2" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#0a2a6a"/><stop offset="1" stop-color="#00a3ff"/></linearGradient></defs><circle cx="48" cy="30" r="22" fill="url(#m2)" opacity=".25"/><circle cx="48" cy="30" r="22" fill="none" stroke="url(#m1)" stroke-width="6"/><circle cx="40" cy="27" r="2.6" fill="#ffffff"/><circle cx="56" cy="27" r="2.6" fill="#ffffff"/><path d="M38 34c3.5 6 16.5 6 20 0" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/><text x="48" y="64" text-anchor="middle" font-size="14" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto" font-weight="900" fill="#ffffff" stroke="#0a2a6a" stroke-width="1.6" paint-order="stroke">MALAKAS</text></svg>`;
const TWEAKING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 96 72"><defs><linearGradient id="t1" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#00a3ff"/><stop offset="1" stop-color="#ffffff"/></linearGradient><linearGradient id="t2" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#00a3ff"/><stop offset="1" stop-color="#0a2a6a"/></linearGradient></defs><circle cx="48" cy="30" r="22" fill="url(#t2)" opacity=".22"/><circle cx="48" cy="30" r="22" fill="none" stroke="url(#t1)" stroke-width="6"/><path d="M36 16l8-6 8 6" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="48" cy="9" r="3" fill="#ffffff"/><circle cx="40" cy="27" r="2.6" fill="#ffffff"/><circle cx="56" cy="27" r="2.6" fill="#ffffff"/><path d="M38 36c3-3 17-3 20 0" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/><text x="48" y="64" text-anchor="middle" font-size="14" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto" font-weight="900" fill="#ffffff" stroke="#0a2a6a" stroke-width="1.6" paint-order="stroke">TWEAKING</text></svg>`;

const CUSTOM_EMOJI_URI_BY_TOKEN: Record<(typeof CUSTOM_EMOJI_TOKENS)[number], string> = {
  ':BASED:': `data:image/svg+xml;utf8,${encodeURIComponent(BASED_SVG)}`,
  ':LFB!:': `data:image/svg+xml;utf8,${encodeURIComponent(LFB_SVG)}`,
  ':MALAKAS:': `data:image/svg+xml;utf8,${encodeURIComponent(MALAKAS_SVG)}`,
  ':TWEAKING:': `data:image/svg+xml;utf8,${encodeURIComponent(TWEAKING_SVG)}`,
};

const LOCAL_MESSAGES_KEY = 'room:local_messages:v1';
const LOCAL_CHAT_CHANNEL = 'room:local_chat:v1';
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const TYPING_IDLE_MS = 1400;
const LOCAL_IDENTITY_KEY = 'room:identity_mode:v1';
const ROOM_ID = 'global';
const MOSHA_USER_ID = 'mosha-bot';
const MOSHA_NAME = 'Mo$ha';
const MOSHA_ROOM_GREETING_PREFIX = 'songchainn:mosha-room-greeted:v1:';
const MOSHA_MODE_KEY = 'songchainn:mosha-room-mode:v1';

/** Whether a name belongs to an artist in the catalogue, founding or published. */
function isKnownArtistName(name: string): boolean {
  const wanted = name.trim().toLowerCase();
  return Boolean(wanted) && liveArtists().some(a => a.name.trim().toLowerCase() === wanted);
}

function stripUrls(text: string) {
  const withoutUrls = text.replace(
    /\b(?:https?:\/\/|www\.)\S+\b/gi,
    ''
  );
  return withoutUrls.replace(/\s+/g, ' ').trim();
}

function normalizeRoomName(name: string) {
  const cleaned = name.trim().replace(/\s+/g, ' ');
  return cleaned.slice(0, 20);
}

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function isMissingTableError(error: unknown) {
  const message = typeof (error as any)?.message === 'string' ? (error as any).message : '';
  return (
    message.includes("Could not find the table 'public.") ||
    message.includes('in the schema cache') ||
    message.includes('does not exist')
  );
}

function isMissingColumnError(error: unknown) {
  const message = typeof (error as any)?.message === 'string' ? (error as any).message : '';
  return message.includes("Could not find the '") && message.includes("' column");
}

function hasMissingColumn(error: unknown, column: string) {
  const message = typeof (error as any)?.message === 'string' ? (error as any).message : '';
  return message.includes(`Could not find the '${column}' column`);
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function makeMessageId() {
  const maybeCrypto = globalThis.crypto as Crypto | undefined;
  if (maybeCrypto && 'randomUUID' in maybeCrypto && typeof maybeCrypto.randomUUID === 'function') {
    return maybeCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function coerceRoomMessage(row: any): RoomMessage | null {
  if (!row || typeof row !== 'object') return null;
  const id = typeof row.id === 'string' ? row.id : '';
  const userId = typeof row.user_id === 'string' ? row.user_id : '';
  const roomName = typeof row.room_name === 'string' ? row.room_name : '';
  const createdAt = typeof row.created_at === 'string' ? row.created_at : new Date().toISOString();
  const message = typeof row.message === 'string' ? row.message : undefined;
  const content = typeof row.content === 'string' ? row.content : (message ?? '');
  const replyTo = typeof row.reply_to_message_id === 'string' ? row.reply_to_message_id : null;
  if (!id || !userId || !roomName || !content) return null;
  return {
    id,
    user_id: userId,
    room_name: roomName,
    content,
    message,
    created_at: createdAt,
    reply_to_message_id: replyTo,
  };
}

function extractMentions(text: string) {
  const matches = text.matchAll(/@([a-z0-9_][a-z0-9_-]{1,19})/gi);
  const names = new Set<string>();
  for (const match of matches) {
    const name = match[1]?.trim();
    if (name) names.add(name);
  }
  return [...names];
}

function formatCountdownSeconds(totalSeconds: number) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function renderMessageWithCustomEmojis(text: string, options?: { allowStickers?: boolean }) {
  const allowStickers = options?.allowStickers ?? true;
  const trimmed = text.trim();
  if (allowStickers && STICKER_EMOJI_TOKENS.has(trimmed)) {
    const uri = CUSTOM_EMOJI_URI_BY_TOKEN[trimmed as (typeof CUSTOM_EMOJI_TOKENS)[number]];
    return (
      <img
        src={uri}
        alt={trimmed}
        className="inline-block h-28 w-28 sm:h-32 sm:w-32"
        loading="lazy"
      />
    );
  }
  const tokens = Object.keys(CUSTOM_EMOJI_URI_BY_TOKEN) as Array<keyof typeof CUSTOM_EMOJI_URI_BY_TOKEN>;
  const firstIndex = tokens
    .map(token => ({ token, index: text.indexOf(token) }))
    .filter(x => x.index >= 0)
    .sort((a, b) => a.index - b.index)[0];

  if (!firstIndex) return withHdEmoji(text);

  const nodes: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  while (cursor < text.length) {
    const next = tokens
      .map(token => ({ token, index: text.indexOf(token, cursor) }))
      .filter(x => x.index >= 0)
      .sort((a, b) => a.index - b.index)[0];

    if (!next) {
      nodes.push(...withHdEmoji(text.slice(cursor), 20, `t${key++}`));
      break;
    }

    if (next.index > cursor) nodes.push(...withHdEmoji(text.slice(cursor, next.index), 20, `t${key++}`));
    const uri = CUSTOM_EMOJI_URI_BY_TOKEN[next.token as (typeof CUSTOM_EMOJI_TOKENS)[number]];
    const isSticker = allowStickers && STICKER_EMOJI_TOKENS.has(next.token as (typeof CUSTOM_EMOJI_TOKENS)[number]);
    if (isSticker && nodes.length > 0) {
      nodes.push(<br key={`ce-br-${key++}`} />);
    }
    nodes.push(
      <img
        key={`ce-${key++}`}
        src={uri}
        alt={next.token}
        className={
          isSticker
            ? 'inline-block align-[-4px] h-24 w-24 sm:h-28 sm:w-28'
            : 'inline-block align-[-2px] h-6 w-6 sm:h-7 sm:w-7'
        }
        loading="lazy"
      />
    );
    if (isSticker && next.index + next.token.length < text.length) {
      nodes.push(<br key={`ce-br-${key++}`} />);
    }
    cursor = next.index + next.token.length;
  }

  return nodes;
}

function getMentionTrigger(text: string, cursorIndex: number) {
  const safeCursor = Math.max(0, Math.min(cursorIndex, text.length));
  const beforeCursor = text.slice(0, safeCursor);
  const atIndex = beforeCursor.lastIndexOf('@');
  if (atIndex < 0) return null;
  if (atIndex > 0 && /[a-z0-9_-]/i.test(beforeCursor[atIndex - 1] ?? '')) return null;
  const query = beforeCursor.slice(atIndex + 1);
  if (query.includes(' ') || query.includes('\n') || query.includes('\t')) return null;
  return { atIndex, query };
}

function buildMoshaReply(params: {
  content: string;
  currentSongTitle: string | null;
  currentArtistName: string | null;
  mode: 'vibe' | 'chat';
}) {
  const text = params.content.toLowerCase();
  const songRef = params.currentSongTitle ? ` "${params.currentSongTitle}"` : '';
  const artistRef = params.currentArtistName ? ` ${params.currentArtistName}` : '';
  const vibeMode = params.mode === 'vibe';

  if (text.includes('hello') || text.includes('hi') || text.includes('hey')) {
    return vibeMode
      ? `Hey fam, Mo$ha here. Glad you pulled me in. We vibing${songRef ? ` with${songRef}` : ''}.`
      : `Hey. Mo$ha here. I am active in this room and ready to help.`;
  }
  if (text.includes('recommend') || text.includes('suggest') || text.includes('play')) {
    return vibeMode
      ? `Try keeping it on${songRef || ' this wave'} and spin more from${artistRef || ' $ongChainn artists'} next.`
      : `Recommendation: continue with${songRef || ' this song'}, then queue more from${artistRef || ' top $ongChainn artists'}.`;
  }
  if (text.includes('sad') || text.includes('down') || text.includes('tired')) {
    return vibeMode
      ? `I got you. Let us slow it down with soulful $ongChainn cuts, then build your energy back.`
      : `Noted. I suggest a calmer sequence first, then a gradual energy build.`;
  }
  if (text.includes('hype') || text.includes('turn up') || text.includes('energy')) {
    return vibeMode
      ? `Say less. We can run high-energy $ongChainn anthems and keep the room loud.`
      : `Understood. I suggest switching to high-energy tracks for this room.`;
  }
  return vibeMode
    ? `I hear you. Based on this room context, I would keep pushing${artistRef ? ` ${artistRef}` : ' fresh $ongChainn artists'} while this vibe is hot.`
    : `I hear you. Based on room context, I recommend${artistRef ? ` ${artistRef}` : ' fresh $ongChainn artists'} for the next run.`;
}

export default function Room() {
  const navigate = useNavigate();
  const { user, isArtist, artistId } = useAuth();
  const { isPlaying, isRoomMode, currentSong, isRoomHidden } = usePlayerState();
  const { enterRoomMode, exitRoomMode, setVolume, volume, play, hideRoom, showRoom } = usePlayerActions();
  const { isArtistLiked, toggleLikeArtist, isLoading: isAudienceInteractionsLoading } = useAudienceInteractions();
  // Loving the record that is on, without leaving the Room.
  const { toggleLike, isLiked, sendPulse } = useEngagement();
  const catalog = useLiveCatalog();
  // The name this artist goes by in the Room, from the live catalogue, so an
  // artist who joined through the app can post as themselves too.
  const myArtistName = useMemo(
    () => (isArtist && artistId ? catalog.artistById.get(String(artistId))?.name ?? null : null),
    [artistId, catalog, isArtist],
  );

  // Every record the Room plays, and the Room's one schedule. The server keeps
  // the schedule, so everybody in here hears the same second of the same song
  // (RoomTimelineSync holds the player to it on every page).
  const { songs: roomSongs, byId: roomSongById } = useRoomSongs();
  const { data: timeline } = useRoomTimeline(Boolean(user));

  const [roomName, setRoomName] = useState<string>('');
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [replyTo, setReplyTo] = useState<RoomMessage | null>(null);
  const [chatBackend, setChatBackend] = useState<'supabase' | 'local'>('supabase');
  const [liveUsers, setLiveUsers] = useState<RoomLiveUser[]>([]);
  const [mentionState, setMentionState] = useState<{ atIndex: number; query: string; activeIndex: number } | null>(null);
  const [moshaMode, setMoshaMode] = useState<'vibe' | 'chat'>(() => {
    try {
      const stored = localStorage.getItem(MOSHA_MODE_KEY);
      return stored === 'chat' ? 'chat' : 'vibe';
    } catch {
      return 'vibe';
    }
  });

  const [isNamePromptOpen, setIsNamePromptOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);
  const [isIdentityPromptOpen, setIsIdentityPromptOpen] = useState(false);
  const [isRequestOpen, setIsRequestOpen] = useState(false);
  const [identityDraft, setIdentityDraft] = useState<'artist' | 'incognito'>('incognito');

  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [onlineCount, setOnlineCount] = useState(0);
  const [typingUsersById, setTypingUsersById] = useState<Record<string, string>>({});
  const [segmentNowMs, setSegmentNowMs] = useState(() => Date.now());
  const [reactionsByMessageId, setReactionsByMessageId] = useState<Record<string, Record<string, number>>>({});
  const [myReactionsByMessageId, setMyReactionsByMessageId] = useState<Record<string, Record<string, boolean>>>({});
  const [roomPulseSummary, setRoomPulseSummary] = useState<{ count: number } | null>(null);
  const { isSongCached } = useOfflineAudio();

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef('');
  const lastCursorRef = useRef(0);
  const shouldAutoScrollRef = useRef(true);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const isPlayingRef = useRef(false);
  const roomEnterAtRef = useRef<number>(0);
  const roomNameRef = useRef('');
  const [presenceChannel, setPresenceChannel] = useState<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const typingSentRef = useRef(false);
  const typingSeenAtRef = useRef<Record<string, number>>({});
  const roomSounds = useRoomSoundsOn();
  // Everyone talking on screen, so the chat shows faces rather than initials.
  const faces = useProfilePictures(messages.map((m) => m.user_id));
  const pulseBannerTimeoutRef = useRef<number | null>(null);
  const hasMoshaGreetedRef = useRef(false);
  const lastMoshaReplyToIdRef = useRef<string | null>(null);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    roomNameRef.current = roomName;
  }, [roomName]);

  useEffect(() => {
    try {
      localStorage.setItem(MOSHA_MODE_KEY, moshaMode);
    } catch {
      void 0;
    }
  }, [moshaMode]);

  /**
   * With the Room on screen, the ping is the whole notification.
   *
   * Mentions and reactions roll into one line in the bell for somebody who has
   * hidden the Room and gone elsewhere. For somebody sitting here reading, that
   * line is noise about things they watched happen, so it is marked seen while
   * they are looking (founder, 16 Sep 2026).
   */
  useEffect(() => {
    if (!user) return;
    const clear = () => {
      if (document.visibilityState !== 'visible') return;
      void (supabase as any)
        .from('notifications')
        .update({ is_read: true, seen_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('type', 'room_activity')
        .eq('is_read', false)
        .then(({ error }: { error: unknown }) => {
          if (error && import.meta.env.DEV) console.warn('[room] could not clear room notifications', error);
        });
    };
    clear();
    const timer = window.setInterval(clear, 10_000);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [user]);

  // Your name, for the "joined the Room" line everyone else sees.
  useEffect(() => {
    if (roomName) announceRoomName(roomName);
  }, [roomName]);

  const broadcastRoomMessage = useCallback((message: RoomMessage) => {
    const channel = presenceChannel;
    if (!channel) return;
    channel
      .send({
        type: 'broadcast',
        event: 'message',
        payload: message,
      })
      .catch(() => {
        void 0;
      });
  }, [presenceChannel]);

  const broadcastRoomReaction = useCallback((reaction: { message_id: string; emoji: string; delta: number; user_id: string }) => {
    const channel = presenceChannel;
    if (!channel) return;
    channel
      .send({
        type: 'broadcast',
        event: 'reaction',
        payload: reaction,
      })
      .catch(() => {
        void 0;
      });
  }, [presenceChannel]);

  const applyReactionDelta = useCallback((messageId: string, emoji: string, delta: number) => {
    setReactionsByMessageId(prev => {
      const existing = prev[messageId] ?? {};
      const nextCount = Math.max(0, (existing[emoji] ?? 0) + delta);
      return {
        ...prev,
        [messageId]: {
          ...existing,
          [emoji]: nextCount,
        },
      };
    });
  }, []);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    if (!roomName) return;
    const channel = supabase
      .channel(`pulse-${roomName}`)
      .on('broadcast', { event: 'pulse' }, (msg) => {
        const { songId: pulseSongId } = (msg.payload ?? {}) as { songId?: string };
        if (!pulseSongId) return;
        if (currentSong && pulseSongId !== currentSong.id) return;
        setRoomPulseSummary(prev => ({ count: (prev?.count ?? 0) + 1 }));
        if (pulseBannerTimeoutRef.current) {
          window.clearTimeout(pulseBannerTimeoutRef.current);
        }
        pulseBannerTimeoutRef.current = window.setTimeout(() => {
          setRoomPulseSummary(null);
        }, 4000);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      if (pulseBannerTimeoutRef.current) {
        window.clearTimeout(pulseBannerTimeoutRef.current);
        pulseBannerTimeoutRef.current = null;
      }
    };
  }, [currentSong, roomName]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setSegmentNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, []);

  /** The song the room is on this moment and how far into it, ready to walk in. */
  const roomStartPoint = useCallback(() => {
    if (!timeline) return null;
    const now = roomClock(timeline);
    const { current, next } = roomEntriesAt(timeline, now);
    const song = current ? roomSongById.get(current.songId) : undefined;
    if (!current || !song) return null;
    const nextSong = next ? roomSongById.get(next.songId) : undefined;
    return { songs: nextSong ? [song, nextSong] : [song], startTime: Math.max(0, (now - current.startsAt) / 1000) };
  }, [roomSongById, timeline]);

  // Walk in on the song the room is playing, at the moment it is at. Once in,
  // the schedule keeps this listener there, so coming back to this screen from
  // a hidden Room changes nothing about what is playing.
  const hasEnteredRef = useRef(false);
  useEffect(() => {
    if (!user || hasEnteredRef.current) return;
    if (isRoomMode) {
      hasEnteredRef.current = true;
      showRoom();
      return;
    }
    const start = roomStartPoint();
    if (!start) return;
    hasEnteredRef.current = true;
    roomEnterAtRef.current = Date.now();
    void enterRoomMode(start.songs, { startIndex: 0, startTime: start.startTime }).then(ok => {
      setAutoplayBlocked(!ok);
    });
  }, [enterRoomMode, isRoomMode, roomStartPoint, showRoom, user]);

  useEffect(() => {
    if (!isRoomMode) return;
    if (autoplayBlocked) return;
    if (!currentSong) return;
    if (isPlaying) return;
    if (roomEnterAtRef.current && Date.now() - roomEnterAtRef.current < 2000) return;
    void play();
  }, [autoplayBlocked, currentSong, isPlaying, isRoomMode, play]);

  const loadLocalMessages = useCallback(() => {
    const raw = localStorage.getItem(LOCAL_MESSAGES_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as RoomMessage[];
      if (!Array.isArray(parsed)) return [];
      const cutoff = Date.now() - ROOM_TTL_MS;
      return parsed
        .filter(m => new Date(m.created_at).getTime() >= cutoff)
        .slice(-50);
    } catch {
      return [];
    }
  }, []);

  const persistLocalMessages = useCallback((next: RoomMessage[]) => {
    const cutoff = Date.now() - ROOM_TTL_MS;
    const trimmed = next
      .filter(m => new Date(m.created_at).getTime() >= cutoff)
      .slice(-50);
    localStorage.setItem(LOCAL_MESSAGES_KEY, JSON.stringify(trimmed));
  }, []);

  useEffect(() => {
    if (chatBackend !== 'local') return;
    setMessages(loadLocalMessages());
  }, [chatBackend, loadLocalMessages]);

  useEffect(() => {
    if (chatBackend !== 'local') return;
    const channel = new BroadcastChannel(LOCAL_CHAT_CHANNEL);
    broadcastRef.current = channel;
    channel.onmessage = event => {
      const payload = event.data as
        | { type: 'message'; message: RoomMessage }
        | { type: 'reaction'; reaction: { message_id: string; emoji: string; delta: number; user_id: string } }
        | undefined;
      if (!payload) return;
      if (payload.type === 'message') {
        setMessages(prev => {
          if (prev.some(m => m.id === payload.message.id)) return prev;
          const updated = [...prev, payload.message];
          if (updated.length > 50) updated.shift();
          persistLocalMessages(updated);
          return updated;
        });
        return;
      }
      if (payload.type === 'reaction') {
        applyReactionDelta(payload.reaction.message_id, payload.reaction.emoji, payload.reaction.delta);
      }
    };
    return () => {
      channel.close();
      broadcastRef.current = null;
    };
  }, [applyReactionDelta, chatBackend, persistLocalMessages]);

  useEffect(() => {
    if (!user) return;

    const run = async () => {
      const storedIdentity =
        (localStorage.getItem(`${LOCAL_IDENTITY_KEY}:${user.id}`) as 'artist' | 'incognito' | null) ?? null;
      if (storedIdentity) setIdentityDraft(storedIdentity);
      const storedNameRaw = localStorage.getItem(`room_username:${user.id}`) || '';
      const storedName = storedNameRaw ? normalizeRoomName(storedNameRaw) : '';
      if (storedName) {
        setRoomName(storedName);
        setNameDraft(storedName);
        if (storedName !== storedNameRaw) {
          localStorage.setItem(`room_username:${user.id}`, storedName);
        }
      }

      const profileRes = await (supabase as any)
        .from('room_profiles')
        .select('room_name, has_custom_name')
        .eq('user_id', user.id)
        .maybeSingle();

      if (profileRes?.error && isMissingTableError(profileRes.error)) {
        setChatBackend('local');
      }

      // join_room's insert sets room_name to a NOT NULL placeholder ('global')
      // before the user has picked a name — has_custom_name distinguishes a
      // real choice from that placeholder, so this doesn't skip the name
      // prompt just because join_room's RPC happened to land first.
      const hasCustomName = profileRes?.data?.has_custom_name === true;
      const loadedName = hasCustomName ? (profileRes?.data?.room_name as string | undefined) : undefined;
      if (loadedName) {
        const normalized = normalizeRoomName(loadedName);
        setRoomName(normalized);
        setNameDraft(normalized);
        localStorage.setItem(`room_username:${user.id}`, normalized);
      }

      const resolvedArtistName = myArtistName;

      if (isArtist && resolvedArtistName) {
        if (!storedIdentity) {
          setIdentityDraft('incognito');
          setIsIdentityPromptOpen(true);
          if (!loadedName && !storedName) setIsNamePromptOpen(false);
        } else if (storedIdentity === 'artist') {
          const normalized = normalizeRoomName(resolvedArtistName);
          setRoomName(normalized);
          setNameDraft(normalized);
          localStorage.setItem(`room_username:${user.id}`, normalized);
        } else {
          if (!loadedName && !storedName) setIsNamePromptOpen(true);
        }
      } else {
        if (!loadedName && !storedName) setIsNamePromptOpen(true);
      }

      const cutoffIso = new Date(Date.now() - ROOM_TTL_MS).toISOString();
      // room_id is the scope. Without it this query also pulled every WaveWarz
      // battle room's chat into here, showing a battle UUID as the speaker.
      const messagesRes = await (supabase as any)
        .from('room_messages')
        .select('*')
        .eq('room_id', ROOM_ID)
        .gte('created_at', cutoffIso)
        .order('created_at', { ascending: false })
        .limit(50);

      if (messagesRes?.error) {
        if (isMissingTableError(messagesRes.error)) {
          setChatBackend('local');
          const localMessages = loadLocalMessages();
          setMessages(localMessages);
        } else {
          toast.error('Room chat unavailable', { description: messagesRes.error.message });
          setMessages([]);
        }
      } else {
        const raw = (messagesRes?.data as any[] | undefined) ?? [];
        const loaded = raw.map(coerceRoomMessage).filter(Boolean) as RoomMessage[];
        setMessages(loaded.slice().reverse());

        // The reactions on those messages, as they were left. Without this a
        // reaction lived only as a broadcast and was gone after leaving.
        const ids = loaded.map((m) => m.id).filter(Boolean);
        if (ids.length) {
          const reactRes = await (supabase as any)
            .from('room_message_reactions')
            .select('message_id, user_id, emoji')
            .in('message_id', ids);
          if (!reactRes?.error) {
            const counts: Record<string, Record<string, number>> = {};
            const mine: Record<string, Record<string, boolean>> = {};
            for (const r of ((reactRes?.data ?? []) as Array<{ message_id: string; user_id: string; emoji: string }>)) {
              const forMessage = counts[r.message_id] ?? {};
              forMessage[r.emoji] = (forMessage[r.emoji] ?? 0) + 1;
              counts[r.message_id] = forMessage;
              if (r.user_id === user.id) mine[r.message_id] = { ...(mine[r.message_id] ?? {}), [r.emoji]: true };
            }
            setReactionsByMessageId(counts);
            setMyReactionsByMessageId(mine);
          }
        }
      }
      setTimeout(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
      }, 0);
    };

    void run();
  }, [isArtist, loadLocalMessages, myArtistName, user]);

  useEffect(() => {
    if (!user) return;

    const channel = supabase.channel(`room:${ROOM_ID}`);
    setPresenceChannel(channel);

    channel.on('broadcast', { event: 'typing' }, payload => {
      const data = (payload as any)?.payload as { user_id?: string; username?: string; room_name?: string; is_typing?: boolean } | undefined;
      const fromUserId = data?.user_id;
      if (!fromUserId || fromUserId === user.id) return;
      const name = normalizeRoomName(data?.username || data?.room_name || '');
      const label = `${name || 'Someone'} is typing`;
      const now = Date.now();

      setTypingUsersById(prev => {
        const next = { ...prev };
        if (data?.is_typing) {
          next[fromUserId] = label;
        } else {
          delete next[fromUserId];
        }
        return next;
      });

      if (data?.is_typing) {
        typingSeenAtRef.current[fromUserId] = now;
      } else {
        delete typingSeenAtRef.current[fromUserId];
      }
    });

    channel.on('broadcast', { event: 'message' }, payload => {
      const next = (payload as any)?.payload as RoomMessage | undefined;
      if (!next?.id) return;
      setMessages(prev => {
        if (prev.some(m => m.id === next.id)) return prev;
        const updated = [...prev, next];
        if (updated.length > 50) updated.shift();
        if (chatBackend === 'local') persistLocalMessages(updated);
        return updated;
      });
      // The sound for it is RoomCues' job, on every page, not only this one.
    });

    channel.on('broadcast', { event: 'reaction' }, payload => {
      const data = (payload as any)?.payload as { message_id?: string; emoji?: string; delta?: number; user_id?: string } | undefined;
      const messageId = data?.message_id;
      const emoji = typeof data?.emoji === 'string' ? data.emoji : '';
      const delta = typeof data?.delta === 'number' && Number.isFinite(data.delta) ? data.delta : 0;
      if (!messageId || !emoji || !delta) return;
      applyReactionDelta(messageId, emoji, delta);
    });

    channel.subscribe();

    const sweepInterval = window.setInterval(() => {
      const now = Date.now();
      const cutoff = now - 3000;
      const entries = Object.entries(typingSeenAtRef.current)
        .filter(([, seenAt]) => seenAt >= cutoff)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3);

      const keepIds = new Set(entries.map(([id]) => id));
      for (const id of Object.keys(typingSeenAtRef.current)) {
        if (!keepIds.has(id)) delete typingSeenAtRef.current[id];
      }

      setTypingUsersById(prev => {
        const next: Record<string, string> = {};
        for (const [id] of entries) {
          const label = prev[id];
          if (label) next[id] = label;
        }
        return next;
      });
    }, 1000);

    return () => {
      window.clearInterval(sweepInterval);
      typingTimeoutRef.current = null;
      typingSentRef.current = false;
      setPresenceChannel(null);
      typingSeenAtRef.current = {};
      setTypingUsersById({});
      supabase.removeChannel(channel);
    };
  }, [applyReactionDelta, chatBackend, persistLocalMessages, user]);

  useEffect(() => {
    if (!user) return;

    let isActive = true;
    // Read the name through the ref at call time so name changes never
    // tear down and rebuild presence (that caused the glitchy entry).
    const getFallbackName = () => normalizeRoomName(roomNameRef.current || '') || 'Guest';

    const setOptimisticSelf = () => {
      const optimisticUser: RoomLiveUser = {
        user_id: user.id,
        room_name: getFallbackName(),
        joined_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
      };
      // Only when nobody else can be read: just this person. It used to add
      // one to whatever was there and keep the old names, so every empty read
      // (a realtime change arriving before the view caught up) pushed the
      // count up by one and kept people listed who had already left.
      setLiveUsers([optimisticUser]);
      setOnlineCount(1);
    };

    const refreshLiveUsers = async () => {
      const liveRes = await (supabase as any)
        .from('room_live_users')
        .select('*')
        .eq('room_id', ROOM_ID);

      if (!isActive) return;

      const byUserId = new Map<string, RoomLiveUser>();
      const addRows = (rows: any[]) => {
        for (const row of rows) {
          const userId = typeof row?.user_id === 'string' ? row.user_id : '';
          if (!userId) continue;
          const name = typeof row?.room_name === 'string' ? normalizeRoomName(row.room_name) : '';
          const joinedAt = typeof row?.joined_at === 'string' ? row.joined_at : null;
          const lastSeenAt = typeof row?.last_seen_at === 'string' ? row.last_seen_at : null;
          const existing = byUserId.get(userId);
          if (!existing) {
            byUserId.set(userId, { user_id: userId, room_name: name || 'Guest', joined_at: joinedAt, last_seen_at: lastSeenAt });
            continue;
          }
          const existingJoined = existing.joined_at ? new Date(existing.joined_at).getTime() : 0;
          const nextJoined = joinedAt ? new Date(joinedAt).getTime() : 0;
          if (nextJoined > existingJoined) {
            byUserId.set(userId, { user_id: userId, room_name: name || 'Guest', joined_at: joinedAt, last_seen_at: lastSeenAt });
          }
        }
      };

      addRows(Array.isArray(liveRes?.data) ? liveRes.data : []);

      if (byUserId.size === 0) {
        // Only trust room_profiles rows with a fresh heartbeat — is_active
        // alone lingers when a user closes the app without leave_room.
        const freshCutoff = new Date(Date.now() - 90 * 1000).toISOString();
        const profileRes = await (supabase as any)
          .from('room_profiles')
          .select('*')
          .eq('room_id', ROOM_ID)
          .eq('is_active', true)
          .gte('last_seen_at', freshCutoff);
        if (!isActive) return;
        addRows(Array.isArray(profileRes?.data) ? profileRes.data : []);
      }

      if (byUserId.size === 0) {
        setOptimisticSelf();
        return;
      }

      const nextUsers = [...byUserId.values()]
        .sort((a, b) => {
          const timeA = a.joined_at ? new Date(a.joined_at).getTime() : 0;
          const timeB = b.joined_at ? new Date(b.joined_at).getTime() : 0;
          return timeA - timeB;
        });

      setLiveUsers(nextUsers);
      setOnlineCount(nextUsers.length);
    };

    // Joining, the heartbeat and leaving belong to RoomPresenceKeeper alone.
    // This page used to keep a heartbeat of its own as well, and a beat that
    // landed just after leave_room marked the person active again, so somebody
    // who had left kept counting as live (founder, 14 Sep 2026).
    setOptimisticSelf();
    void refreshLiveUsers();

    const profilesChannel = supabase
      .channel(`room-profiles:${ROOM_ID}:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_profiles', filter: `room_id=eq.${ROOM_ID}` },
        () => {
          void refreshLiveUsers();
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void refreshLiveUsers();
        }
      });

    return () => {
      isActive = false;
      supabase.removeChannel(profilesChannel);
      // Do NOT leave_room here: the user may have only hidden the room
      // while still listening. RoomPresenceKeeper (app level) leaves the
      // room when room mode actually ends, keeping the live count honest.
      setLiveUsers([]);
      setOnlineCount(0);
    };
  }, [user]);

  const mergeRecentMessages = useCallback((incoming: RoomMessage[]) => {
    setMessages(prev => {
      const byId = new Map<string, RoomMessage>();
      for (const m of prev) byId.set(m.id, m);
      for (const m of incoming) byId.set(m.id, m);
      const merged = [...byId.values()]
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .slice(-50);
      return merged;
    });
  }, []);

  const fetchRecentMessages = useCallback(async () => {
    const cutoffIso = new Date(Date.now() - ROOM_TTL_MS).toISOString();
    const messagesRes = await (supabase as any)
      .from('room_messages')
      .select('*')
      .eq('room_id', ROOM_ID)
      .gte('created_at', cutoffIso)
      .order('created_at', { ascending: false })
      .limit(50);
    if (messagesRes?.error) return;
    const raw = (messagesRes?.data as any[] | undefined) ?? [];
    const loaded = raw.map(coerceRoomMessage).filter(Boolean) as RoomMessage[];
    mergeRecentMessages(loaded);
  }, [mergeRecentMessages]);

  useEffect(() => {
    if (!user) return;
    if (chatBackend !== 'supabase') return;

    let isActive = true;

    const tick = () => {
      if (!isActive) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchRecentMessages();
    };

    const interval = window.setInterval(tick, 2000);
    const onFocus = () => tick();
    const onVisibility = () => tick();

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    tick();

    return () => {
      isActive = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [chatBackend, fetchRecentMessages, user]);

  useEffect(() => {
    if (!user) return;
    if (chatBackend !== 'supabase') return;

    const channel = supabase.channel('room-messages-realtime');

    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'room_messages', filter: `room_id=eq.${ROOM_ID}` }, payload => {
      const eventType = (payload as any)?.eventType as string | undefined;
      if (eventType === 'INSERT' || eventType === 'UPDATE') {
        const next = coerceRoomMessage((payload as any)?.new);
        if (!next) return;
        mergeRecentMessages([next]);
        return;
      }
      if (eventType === 'DELETE') {
        const deletedId = (payload as any)?.old?.id as string | undefined;
        if (!deletedId) return;
        setMessages(prev => prev.filter(m => m.id !== deletedId));
      }
    });

    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        void fetchRecentMessages();
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        void fetchRecentMessages();
      }
    });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [chatBackend, fetchRecentMessages, mergeRecentMessages, user]);

  const appendMoshaMessage = useCallback((text: string, replyTo: string | null = null, toEveryone = false) => {
    if (!text.trim()) return;
    const next: RoomMessage = {
      id: makeMessageId(),
      user_id: MOSHA_USER_ID,
      room_name: MOSHA_NAME,
      content: text.trim().slice(0, 280),
      message: text.trim().slice(0, 280),
      created_at: new Date().toISOString(),
      reply_to_message_id: replyTo,
    };
    // An answer is for the whole Room to see, not only the person who asked.
    if (toEveryone) broadcastRoomMessage(next);
    setMessages(prev => {
      if (prev.some((m) => m.id === next.id)) return prev;
      const updated = [...prev, next].slice(-50);
      if (chatBackend === 'local') persistLocalMessages(updated);
      return updated;
    });
  }, [broadcastRoomMessage, chatBackend, persistLocalMessages]);

  useEffect(() => {
    if (!user || hasMoshaGreetedRef.current) return;
    const greetingKey = `${MOSHA_ROOM_GREETING_PREFIX}${user.id}`;
    if (typeof window !== 'undefined' && localStorage.getItem(greetingKey) === 'shown') {
      hasMoshaGreetedRef.current = true;
      return;
    }
    hasMoshaGreetedRef.current = true;
    const timer = window.setTimeout(() => {
      appendMoshaMessage('Hello fam, Mo$ha in the room. I stay quiet while you chat, just @ me when you need me.');
      try {
        localStorage.setItem(greetingKey, 'shown');
      } catch {
        void 0;
      }
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [appendMoshaMessage, user]);

  useEffect(() => {
    if (!messages.length) return;
    const latest = messages[messages.length - 1];
    if (!latest || latest.user_id === MOSHA_USER_ID) return;
    // Only the asker's device asks him, so he answers once and everyone sees it.
    if (!user || latest.user_id !== user.id) return;
    if (lastMoshaReplyToIdRef.current === latest.id) return;

    const raw = (latest.content || latest.message || '').trim();
    if (!raw) return;
    const lower = raw.toLowerCase();
    const isReplyToMosha = latest.reply_to_message_id
      ? messages.some((m) => m.id === latest.reply_to_message_id && m.user_id === MOSHA_USER_ID)
      : false;
    const callsMosha =
      lower.includes('mosha') ||
      lower.includes('mo$ha') ||
      /@mo[a-z$]*/i.test(lower);
    if (!isReplyToMosha && !callsMosha) return;

    lastMoshaReplyToIdRef.current = latest.id;
    // He answers from his real brain, in public: the server's 'room' surface
    // keeps it short and never says anything private about the asker.
    const playing = currentSong ? ` (Playing in the Room right now: "${currentSong.title}" by ${currentSong.artist}.)` : '';
    const fallback = () =>
      buildMoshaReply({
        content: raw,
        currentSongTitle: currentSong?.title || null,
        currentArtistName: currentSong?.artist || null,
        mode: moshaMode,
      });
    let answered = false;
    void askMosha([{ role: 'user', content: `${latest.room_name || 'Someone'} asks in the Room: ${raw}${playing}` }], 'room')
      .then((reply) => {
        answered = true;
        appendMoshaMessage(reply?.trim() ? reply : fallback(), latest.id, true);
      })
      .catch(() => {
        if (!answered) appendMoshaMessage(fallback(), latest.id, true);
      });
  }, [appendMoshaMessage, currentSong, messages, moshaMode, user]);

  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  const handleListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 80;
  }, []);

  const applyRoomName = useCallback(async (nextName: string) => {
    if (!user) return;
    const normalized = normalizeRoomName(nextName);
    if (normalized.length < 2) return;

    // Save first, then close. This used to close the prompt and write the name
    // to localStorage before the upsert ran, so a rejected name (room_profiles
    // has a unique index on lower(room_name)) left the prompt shut, the local
    // name set, and the server unchanged. On the next visit the prompt came
    // straight back, which read as "I already did this and it did not take".
    setIsSavingName(true);
    const { error } = await (supabase as any)
      .from('room_profiles')
      .upsert(
        { user_id: user.id, room_id: ROOM_ID, room_name: normalized, has_custom_name: true, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      );

    setIsSavingName(false);
    if (error) {
      if (isMissingTableError(error)) {
        // No table to save to, so the local name is all there is. Take it.
        localStorage.setItem(`room_username:${user.id}`, normalized);
        setRoomName(normalized);
        setNameDraft(normalized);
        setIsNamePromptOpen(false);
        setChatBackend('local');
        return;
      }
      const taken = /duplicate key|unique/i.test(error.message || '');
      toast.error(
        taken ? 'That name is already taken in the Room' : 'Could not save Room name',
        { description: taken ? 'Pick another one and try again.' : error.message },
      );
      return;
    }

    localStorage.setItem(`room_username:${user.id}`, normalized);
    setRoomName(normalized);
    setNameDraft(normalized);
    setIsNamePromptOpen(false);
  }, [user]);

  const saveRoomName = useCallback(async () => {
    if (!user) return;
    const normalized = normalizeRoomName(nameDraft);
    if (normalized.length < 2) return;

    if ((!isArtist || identityDraft === 'incognito') && isKnownArtistName(normalized)) {
      toast.error('That name is reserved for verified artists.');
      return;
    }

    await applyRoomName(normalized);
  }, [applyRoomName, identityDraft, isArtist, nameDraft, user]);

  const applyArtistIdentity = useCallback(async (mode: 'artist' | 'incognito') => {
    if (!user) return;
    if (!isArtist) return;
    const resolvedArtistName = findArtist(artistId)?.name ?? null;
    if (!resolvedArtistName) return;

    localStorage.setItem(`${LOCAL_IDENTITY_KEY}:${user.id}`, mode);
    setIdentityDraft(mode);
    setIsIdentityPromptOpen(false);

    if (mode === 'artist') {
      await applyRoomName(resolvedArtistName);
      setIsNamePromptOpen(false);
    } else {
      const normalizedArtistName = normalizeRoomName(resolvedArtistName);
      const normalizedCurrent = normalizeRoomName(roomName || '');
      if (!normalizedCurrent || normalizedCurrent === normalizedArtistName) {
        setNameDraft('');
        setIsNamePromptOpen(true);
      }
    }
  }, [applyRoomName, artistId, isArtist, roomName, user]);

  const createMentionNotifications = useCallback(async (cleanedMessage: string) => {
    if (!user) return;
    if (chatBackend !== 'supabase') return;
    const mentions = extractMentions(cleanedMessage);
    if (mentions.length === 0) return;

    const mentionedUserIds = new Set<string>();
    for (const mention of mentions) {
      const res = await (supabase as any)
        .from('room_profiles')
        .select('user_id')
        .ilike('room_name', escapeLikePattern(mention))
        .maybeSingle();

      if (res?.error && isMissingTableError(res.error)) return;
      const mentionedUserId = res?.data?.user_id as string | undefined;
      if (mentionedUserId && mentionedUserId !== user.id) {
        mentionedUserIds.add(mentionedUserId);
      }
    }

    const ids = [...mentionedUserIds];
    if (ids.length === 0) return;

    // One line in their bell that counts up, rather than a row per mention.
    // Somebody who gets three mentions and two reactions should find one
    // notification saying so, not five (founder, 16 Sep 2026).
    const results = await Promise.all(
      ids.map((toUserId) =>
        (supabase as any).rpc('room_roll_notification', {
          _user_id: toUserId,
          _kind: 'mention',
          _from: user.id,
        }),
      ),
    );

    if (results.some((res) => res?.error)) {
      toast.error('Could not send those mentions', { description: 'Your message went out, the mentions did not.' });
    }
  }, [chatBackend, user]);

  const sendMessage = useCallback(async () => {
    if (!roomName) {
      setIsNamePromptOpen(true);
      return;
    }

    const cleaned = stripUrls(draft);
    if (!cleaned) return;

    setIsSending(true);
    const { data, error: authError } = await supabase.auth.getUser();
    if (authError || !data?.user) {
      setIsSending(false);
      return;
    }
    const sessionUser = data.user;

    const optimisticId = makeMessageId();
    const optimistic: RoomMessage = {
      id: optimisticId,
      user_id: sessionUser.id,
      room_name: roomName,
      content: cleaned.slice(0, 280),
      message: cleaned.slice(0, 280),
      created_at: new Date().toISOString(),
      reply_to_message_id: replyTo?.id ?? null,
    };

    setMessages(prev => {
      if (prev.some(m => m.id === optimistic.id)) return prev;
      const updated = [...prev, optimistic];
      if (updated.length > 50) updated.shift();
      if (chatBackend === 'local') persistLocalMessages(updated);
      return updated;
    });
    broadcastRef.current?.postMessage({ type: 'message', message: optimistic });
    broadcastRoomMessage(optimistic);
    // The id travels with it, so a device that hears the broadcast and then
    // the database row does not ping twice for the same message.
    sendRoomCue({ event: 'message', id: optimisticId });
    setDraft('');
    setReplyTo(null);
    shouldAutoScrollRef.current = true;

    if (chatBackend === 'local') {
      setIsSending(false);
      return;
    }

    const fullPayload: any = {
      id: isUuid(optimisticId) ? optimisticId : undefined,
      room_id: 'global',
      user_id: sessionUser.id,
      content: cleaned.slice(0, 280),
      room_name: roomName,
      message: cleaned.slice(0, 280),
      reply_to_message_id: replyTo?.id ?? null,
    };
    if (!fullPayload.id) delete fullPayload.id;

    let res = await (supabase as any).from('room_messages').insert(fullPayload).select('*').single();
    if (res?.error && isMissingColumnError(res.error)) {
      const minimalPayload: any = {
        id: isUuid(optimisticId) ? optimisticId : undefined,
        room_id: ROOM_ID,
        user_id: sessionUser.id,
        room_name: roomName,
        message: cleaned.slice(0, 280),
        reply_to_message_id: replyTo?.id ?? null,
      };
      if (!minimalPayload.id) delete minimalPayload.id;
      if (hasMissingColumn(res.error, 'reply_to_message_id')) delete minimalPayload.reply_to_message_id;
      res = await (supabase as any).from('room_messages').insert(minimalPayload).select('*').single();
    }

    setIsSending(false);
    if (res?.error) {
      if (isMissingTableError(res.error)) {
        setChatBackend('local');
        return;
      }
      toast.error('Message not saved', { description: res.error.message });
      return;
    }

    const inserted = coerceRoomMessage(res?.data);
    if (inserted) mergeRecentMessages([inserted]);
    void createMentionNotifications(cleaned);
  }, [broadcastRoomMessage, chatBackend, createMentionNotifications, draft, mergeRecentMessages, persistLocalMessages, replyTo, roomName]);

  const toggleQuickReaction = useCallback((messageId: string, emoji: string) => {
    if (!user) return;
    const already = Boolean(myReactionsByMessageId[messageId]?.[emoji]);
    const delta = already ? -1 : 1;

    setMyReactionsByMessageId(prev => {
      const existing = prev[messageId] ?? {};
      return {
        ...prev,
        [messageId]: {
          ...existing,
          [emoji]: !already,
        },
      };
    });

    applyReactionDelta(messageId, emoji, delta);

    const payload = { message_id: messageId, emoji, delta, user_id: user.id };
    broadcastRoomReaction(payload);
    // Taking a reaction back is quiet; adding one is heard by the Room.
    if (delta > 0) sendRoomCue({ event: 'reaction', emoji, id: [messageId, user.id, emoji].join(':') });
    if (chatBackend === 'local') {
      broadcastRef.current?.postMessage({ type: 'reaction', reaction: payload });
    } else {
      // Kept, so it is still there after leaving and coming back.
      const table = () => (supabase as any).from('room_message_reactions');
      const write = already
        ? table().delete().eq('message_id', messageId).eq('user_id', user.id).eq('emoji', emoji)
        : table().insert({ message_id: messageId, user_id: user.id, emoji });
      void write.then(({ error }: { error: { code?: string } | null }) => {
        if (!error) return;
        // A reaction to a message seconds old can land before the message's
        // own row does (23503, the foreign key). Give it a moment, once.
        if (!already && error.code === '23503') {
          window.setTimeout(() => {
            void table()
              .insert({ message_id: messageId, user_id: user.id, emoji })
              .then(({ error: again }: { error: unknown }) => {
                if (again) console.warn('room reaction not saved', again);
              });
          }, 2500);
          return;
        }
        console.warn('room reaction not saved', error);
      });
    }
  }, [applyReactionDelta, broadcastRoomReaction, chatBackend, myReactionsByMessageId, user]);

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage();
  }, [sendMessage]);

  const handleRetryAutoplay = useCallback(() => {
    const start = roomStartPoint();
    if (!start) {
      toast.error('The Room is still loading. Try again in a moment.');
      return;
    }
    // Called straight from the tap, and enterRoomMode now starts the audio
    // before it does anything that waits, so the gesture is still valid when
    // play() runs.
    roomEnterAtRef.current = Date.now();
    void enterRoomMode(start.songs, { startIndex: 0, startTime: start.startTime }).then(ok => {
      setAutoplayBlocked(!ok);
      if (!ok) {
        toast.error('Your browser would not start the audio', {
          description: 'Check that this site is not muted in your browser settings, then tap Start again.',
        });
      }
    });
  }, [enterRoomMode, roomStartPoint]);

  const handleVolumeChange = useCallback(([v]: number[]) => {
    setVolume(v / 100);
  }, [setVolume]);

  const setTyping = useCallback((nextTyping: boolean) => {
    const channel = presenceChannel;
    if (!channel || !user) return;
    if (nextTyping && typingSentRef.current) return;

    typingSentRef.current = nextTyping;
    channel
      .send({
        type: 'broadcast',
        event: 'typing',
        payload: { user_id: user.id, room_id: ROOM_ID, username: roomNameRef.current || roomName || 'Guest', is_typing: nextTyping },
      })
      .catch(() => {
        void 0;
      });
  }, [presenceChannel, roomName, user]);

  const insertTextAtCursor = useCallback((textToInsert: string) => {
    const input = inputRef.current;
    const draftValue = draftRef.current;
    const cursor = input?.selectionStart ?? lastCursorRef.current ?? draftValue.length;
    const safeCursor = Math.max(0, Math.min(cursor, draftValue.length));
    const nextValue = `${draftValue.slice(0, safeCursor)}${textToInsert}${draftValue.slice(safeCursor)}`;
    const nextCursor = safeCursor + textToInsert.length;

    setDraft(nextValue);
    setMentionState(null);

    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        void 0;
      }
      lastCursorRef.current = nextCursor;
    });
  }, []);

  const applyMentionSuggestion = useCallback((name: string) => {
    const input = inputRef.current;
    const draftValue = draftRef.current;
    const cursor = input?.selectionStart ?? lastCursorRef.current ?? draftValue.length;
    const trigger = getMentionTrigger(draftValue, cursor);
    if (!trigger) return;

    const before = draftValue.slice(0, trigger.atIndex + 1);
    const after = draftValue.slice(cursor);
    const nextValue = `${before}${name} ${after}`;
    const nextCursor = before.length + name.length + 1;

    setDraft(nextValue);
    setMentionState(null);

    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        void 0;
      }
      lastCursorRef.current = nextCursor;
    });
  }, []);

  const handleDraftChange = useCallback((value: string, cursorIndex: number) => {
    lastCursorRef.current = cursorIndex;
    setDraft(value);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);

    const shouldType = value.trim().length > 0;
    if (shouldType && autoplayBlocked) handleRetryAutoplay();
    if (shouldType) setTyping(true);
    else setTyping(false);

    const trigger = getMentionTrigger(value, cursorIndex);
    if (!trigger) {
      setMentionState(null);
    } else {
      setMentionState(prev => {
        const nextQuery = trigger.query;
        const keepIndex = prev?.query === nextQuery ? prev.activeIndex : 0;
        return { atIndex: trigger.atIndex, query: nextQuery, activeIndex: keepIndex };
      });
    }

    typingTimeoutRef.current = window.setTimeout(() => {
      setTyping(false);
    }, TYPING_IDLE_MS);
  }, [autoplayBlocked, handleRetryAutoplay, setTyping]);

  const knownMentionNames = useMemo(() => {
    const names = new Set<string>([MOSHA_NAME]);
    for (const userEntry of liveUsers) {
      const normalized = normalizeRoomName(userEntry.room_name || '') || `user-${userEntry.user_id.slice(0, 6)}`;
      if (normalized) names.add(normalized);
    }
    for (const message of messages) {
      const normalized = normalizeRoomName(message.room_name);
      if (normalized) names.add(normalized);
    }
    const selfName = normalizeRoomName(roomName || '');
    if (selfName) names.add(selfName);
    const ordered = [...names].sort((a, b) => {
      if (a === MOSHA_NAME) return -1;
      if (b === MOSHA_NAME) return 1;
      return a.localeCompare(b);
    });
    return ordered.slice(0, 50);
  }, [liveUsers, messages, roomName]);

  const mentionSuggestions = useMemo(() => {
    if (!mentionState) return [];
    const q = mentionState.query.trim().toLowerCase();
    const matches = q.length === 0
      ? knownMentionNames
      : knownMentionNames.filter(n => n.toLowerCase().startsWith(q));
    return matches.slice(0, 7);
  }, [knownMentionNames, mentionState]);


  const messageById = useMemo(() => {
    const map = new Map<string, RoomMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  /* ── Song requests ──
     Anybody with 100 SONGCHAINN points can ask the Room for a record (founder,
     15 Sep 2026). A request is a place on the Room's one schedule, so it plays
     next for the whole room, once. */
  const { request: requestRoomSong, cancel: cancelRoomRequest, pending: isRequestPending } = useRoomRequests();
  const { points: myPoints, isLoading: isPointsLoading } = useUserPoints();
  // Everyone behind a record in the Room, with their picture, for the request picker.
  const roomArtists = useMemo(() => {
    const map = new Map<string, { name: string; image?: string }>();
    for (const a of catalog.artists) {
      if (!map.has(a.id)) map.set(a.id, { name: a.name, image: a.profileImage });
    }
    return map;
  }, [catalog]);

  const roomNowEntries = useMemo(() => {
    if (!timeline) return { current: null, next: null };
    return roomEntriesAt(timeline, segmentNowMs + timeline.offsetMs);
  }, [segmentNowMs, timeline]);
  const { current: roomCurrent, next: roomNext } = roomNowEntries;
  const currentEntryId = roomCurrent?.id ?? null;

  // The line: requests already lined up after the song on now, then the ones waiting.
  const requestLine = useMemo<RoomLineEntry[]>(() => {
    if (!timeline) return [];
    const line: RoomLineEntry[] = [];
    for (const entry of timeline.entries) {
      if (!entry.requestId || entry.id === currentEntryId || !entry.requestedBy) continue;
      if (roomCurrent && entry.startsAt < roomCurrent.startsAt) continue;
      const song = roomSongById.get(entry.songId);
      if (song) line.push({ requestId: entry.requestId, song, requesterId: entry.requestedBy, requesterName: entry.requesterName || 'A listener' });
    }
    for (const waiting of timeline.waiting) {
      const song = roomSongById.get(waiting.songId);
      if (song) line.push({ requestId: waiting.id, song, requesterId: waiting.requestedBy, requesterName: waiting.requesterName || 'A listener' });
    }
    return line;
  }, [currentEntryId, roomCurrent, roomSongById, timeline]);

  // Mo$ha tells the room when somebody asks for a song, and whose song is on.
  const announcedRequestsRef = useRef<Set<string> | null>(null);
  const announcedPlayingRef = useRef<number | null>(null);
  useEffect(() => {
    if (!user || !timeline || roomSongById.size === 0) return;
    const ids = [...timeline.waiting.map((w) => w.id), ...timeline.entries.flatMap((e) => (e.requestId ? [e.requestId] : []))];
    if (announcedRequestsRef.current === null) {
      announcedRequestsRef.current = new Set(ids);
      announcedPlayingRef.current = currentEntryId;
      return;
    }
    for (const r of requestLine) {
      if (announcedRequestsRef.current.has(r.requestId)) continue;
      announcedRequestsRef.current.add(r.requestId);
      appendMoshaMessage(
        r.requesterId === user.id
          ? `Your request is in the line: ${r.song.title} by ${r.song.artist}.`
          : `${r.requesterName} asked for ${r.song.title} by ${r.song.artist}. It is in the line.`,
      );
    }
    const current = roomCurrent;
    if (current && current.id !== announcedPlayingRef.current) {
      announcedPlayingRef.current = current.id;
      const song = roomSongById.get(current.songId);
      if (current.requestId && song) {
        announcedRequestsRef.current.add(current.requestId);
        appendMoshaMessage(
          current.requestedBy === user.id
            ? `Your request is on for the whole room: ${song.title} by ${song.artist}.`
            : `Now playing ${song.title} by ${song.artist}, asked for by ${current.requesterName || 'a listener'}.`,
        );
      }
    }
  }, [appendMoshaMessage, currentEntryId, requestLine, roomCurrent, roomSongById, timeline, user]);

  const handleRequestSong = useCallback(async (song: Song) => {
    const result = await requestRoomSong(song.id, roomName || null);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(`${song.title} is in the line`, {
      // Where it sits, and what it cost, said once and plainly.
      description: [
        result.ahead === 0 ? 'You are first in the line. Your songs never play back to back.' : `Number ${result.ahead + 1} in the line.`,
        result.pointsLeft == null ? 'That was one point.' : `That was one point, you have ${result.pointsLeft.toLocaleString()} left.`,
      ].join(' '),
    });
    setIsRequestOpen(false);
  }, [requestRoomSong, roomName]);

  const handleCancelRequest = useCallback(async (requestId: string) => {
    const error = await cancelRoomRequest(requestId);
    if (error) toast.error(error);
    else toast.success('Request taken back');
  }, [cancelRoomRequest]);

  // What comes up: the next song on the schedule, then the rest of the request line.
  const upNextSongs = useMemo<Array<{ song: Song; requestedBy?: string; mixWhy?: string }>>(() => {
    const out: Array<{ song: Song; requestedBy?: string; mixWhy?: string }> = [];
    const next = roomNext;
    const nextSong = next ? roomSongById.get(next.songId) : undefined;
    if (next && nextSong) out.push({ song: nextSong, requestedBy: next.requestId ? next.requesterName || 'A listener' : undefined, mixWhy: next.mixWhy ?? undefined });
    for (const entry of requestLine) {
      if (next?.requestId === entry.requestId) continue;
      out.push({ song: entry.song, requestedBy: entry.requesterName });
    }
    return out.slice(0, 6);
  }, [requestLine, roomNext, roomSongById]);

  const currentArtist = useMemo(() => {
    if (!currentSong?.artistId) return null;
    return catalog.artistById.get(String(currentSong.artistId)) ?? null;
  }, [catalog, currentSong?.artistId]);

  const isCurrentArtistFollowed = useMemo(() => {
    if (!currentArtist?.id) return false;
    return isArtistLiked(currentArtist.id);
  }, [currentArtist?.id, isArtistLiked]);

  // How far the room is through the song on now, by the schedule's clock.
  const segmentProgress = useMemo(() => {
    const current = roomCurrent;
    if (!current || !timeline) return { elapsed: 0, remaining: 0, progress: 0 };
    const now = segmentNowMs + timeline.offsetMs;
    // The next record comes in under this one, so this one is over when that one starts.
    const until = roomNext ? Math.min(current.endsAt, roomNext.startsAt) : current.endsAt;
    const total = Math.max(1, (until - current.startsAt) / 1000);
    const elapsed = Math.min(total, Math.max(0, (now - current.startsAt) / 1000));
    return { elapsed, remaining: total - elapsed, progress: elapsed / total };
  }, [roomCurrent, roomNext, segmentNowMs, timeline]);

  if (!user) return null;

  return (
    // One screen tall, in three rows: the top bar, the chat (the only part that
    // scrolls) and the composer. The page used to scroll as a whole under a
    // sticky top bar and a fixed composer, so the first and last messages sat
    // behind them.
    <div className="relative isolate flex h-[100dvh] flex-col overflow-hidden bg-black text-zinc-100">
      <AmbientBackground
        pool="theRoom"
        opacity={0.12}
        overlay="text"
        glow
        className="fixed -z-10"
      />
      <div className="z-20 shrink-0 border-b border-white/10 bg-black/85">
        <div className="max-w-3xl lg:max-w-5xl mx-auto space-y-2 px-4 pb-2 pt-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                hideRoom();
                navigate('/');
              }}
              aria-label="Hide the Room and keep listening"
              title="Hide the Room. The music keeps playing."
              className={ROOM_PILL}
            >
              <ChevronDown className="h-4 w-4" />
              <span>Hide</span>
            </button>
            <div className="flex min-w-0 items-center gap-1">
              <div className="min-w-0 truncate text-center text-base font-semibold text-zinc-50">The Room</div>
              <button
                type="button"
                onClick={() => {
                  const next = !roomSounds;
                  setRoomSoundsOn(next);
                  if (next) playRoomCue('message');
                }}
                aria-pressed={roomSounds}
                aria-label={roomSounds ? 'Room sounds are on. Tap to turn them off' : 'Room sounds are off. Tap to turn them on'}
                title={roomSounds ? 'Sounds when people join, message or react' : 'Room sounds are off'}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/10 active:bg-white/15"
              >
                {roomSounds ? <Bell className="h-[18px] w-[18px]" /> : <BellOff className="h-[18px] w-[18px] text-zinc-500" />}
              </button>
            </div>
            <button
              type="button"
              onClick={async () => {
                await exitRoomMode();
                navigate('/');
              }}
              aria-label="Leave the Room and stop the music"
              title="Leave the Room"
              className={`${ROOM_PILL} hover:text-red-300`}
            >
              <LogOut className="h-4 w-4" />
              <span>Leave</span>
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              onClick={async () => {
                const url = `${window.location.origin}/room`;
                try {
                  await navigator.clipboard.writeText(url);
                  toast.success('Invite link copied');
                } catch {
                  toast.error('Could not copy invite link');
                }
              }}
              aria-label="Copy an invite link to the Room"
              className={ROOM_TOOL}
            >
              <UserPlus className="h-[18px] w-[18px] shrink-0" />
              <span className="max-w-full truncate">Invite</span>
            </button>
            <button
              type="button"
              disabled={!currentSong}
              onClick={async () => {
                if (!currentSong) return;
                const songUrl = `${window.location.origin}${songPath(currentSong)}`;
                const roomUrl = `${window.location.origin}/room`;
                try {
                  await navigator.clipboard.writeText(`${songUrl}\n${roomUrl}`);
                  toast.success('Song link copied');
                } catch {
                  toast.error('Could not copy song link');
                }
              }}
              aria-label="Copy a link to the song playing now"
              className={ROOM_TOOL}
            >
              <Share2 className="h-[18px] w-[18px] shrink-0" />
              <span className="max-w-full truncate">Share song</span>
            </button>
            <button
              type="button"
              onClick={() => setMoshaMode((prev) => (prev === 'vibe' ? 'chat' : 'vibe'))}
              aria-pressed={moshaMode === 'chat'}
              aria-label={moshaMode === 'vibe' ? 'Mo$ha is on vibe. Tap to chat with Mo$ha' : 'Mo$ha is on chat. Tap for vibe'}
              className={ROOM_TOOL}
            >
              <Bot className="h-[18px] w-[18px] shrink-0" />
              <span className="max-w-full truncate">{`Mo$ha: ${moshaMode === 'vibe' ? 'Vibe' : 'Chat'}`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isArtist) {
                  setIsIdentityPromptOpen(true);
                  return;
                }
                setNameDraft(roomName || '');
                setIsNamePromptOpen(true);
              }}
              aria-label={roomName ? `Your Room name is ${roomName}. Tap to change it` : 'Set your Room name'}
              className={ROOM_TOOL}
            >
              <UserRound className="h-[18px] w-[18px] shrink-0" />
              <span className="max-w-full truncate">{roomName ? roomName : 'Set name'}</span>
            </button>
          </div>
        </div>
        <div className="max-w-3xl lg:max-w-5xl mx-auto px-4 pb-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>Live room</span>
              </span>
              <span className="hidden sm:inline text-zinc-500">
                Everyone hears the same song.
              </span>
            </div>
            <RoomPeople
              people={liveUsers}
              count={onlineCount}
              selfUserId={user?.id}
              selfName={roomName || undefined}
              moshaName={MOSHA_NAME}
            />
          </div>
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!currentSong) return;
              navigate(songPath(currentSong));
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              if (!currentSong) return;
              e.preventDefault();
              navigate(songPath(currentSong));
            }}
            className="relative w-full flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-left hover:bg-white/10 transition-colors overflow-hidden"
          >
            <div className="absolute left-0 right-0 bottom-0 h-0.5 bg-white/10">
              <div
                className="h-full bg-primary/80"
                style={{ width: `${Math.min(100, Math.max(0, segmentProgress.progress * 100))}%` }}
              />
            </div>
            <div className="w-10 h-10 rounded-xl bg-white/10 overflow-hidden flex-shrink-0">
              {currentSong?.coverImage ? (
                <img
                  src={currentSong.coverImage}
                  alt={currentSong.title}
                  className="w-full h-full object-contain"
                  loading="lazy"
                />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                  <span>Now playing in The Room</span>
                </span>
                <span className="text-zinc-500 truncate">
                  {onlineCount > 0 ? `${onlineCount} listening together` : 'Be the first to listen'}
                </span>
              </div>
              <div className="text-sm text-zinc-100 truncate">
                {currentSong ? currentSong.title : 'Joining the room…'}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400 min-w-0">
                {currentArtist ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/15 transition-colors px-2 py-0.5 max-w-full min-h-10"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      navigate(artistPath(currentArtist.id));
                    }}
                  >
                    <ArtistName name={currentSong?.artist} artistId={currentArtist.id} size={14} />
                  </button>
                ) : (
                  <div className="truncate">
                    {currentSong ? currentSong.artist : 'The playlist starts when you enter'}
                  </div>
                )}
                <div className="text-zinc-500">•</div>
                <div className="flex-shrink-0 tabular-nums text-zinc-400">
                  Next in {formatCountdownSeconds(segmentProgress.remaining)}
                </div>
                <RoomSkipButton />
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={!currentSong}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (currentSong) void toggleLike(currentSong.id);
                    }}
                    aria-pressed={currentSong ? isLiked(currentSong.id) : false}
                    aria-label={currentSong && isLiked(currentSong.id) ? 'Unlike this song' : 'Like this song'}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/10 disabled:opacity-40"
                  >
                    <Heart className={`h-4 w-4 ${currentSong && isLiked(currentSong.id) ? 'fill-current text-rose-400' : ''}`} />
                  </button>
                  <button
                    type="button"
                    disabled={!currentSong}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!currentSong) return;
                      sendPulse(currentSong.id, { positionSeconds: segmentProgress.elapsed });
                    }}
                    aria-label="Pulse this moment to everyone listening"
                    title="Pulse this moment"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/10 disabled:opacity-40"
                  >
                    <HeartPulse className="h-4 w-4" />
                  </button>
                </div>
                {roomPulseSummary && (
                  <>
                    <div className="text-zinc-500">•</div>
                    <div className="flex-shrink-0 tabular-nums text-rose-400">
                      ❤️‍🔥 {roomPulseSummary.count}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          {/* The request line, one tap from asking for a song. */}
          <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 scrollbar-hide" aria-label="Song requests">
            <button
              type="button"
              onClick={() => setIsRequestOpen(true)}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary pl-3.5 pr-4 text-sm font-bold text-primary-foreground"
            >
              <ListPlus className="h-4 w-4" />
              Request a song
            </button>
            {requestLine.length === 0 ? (
              <span className="whitespace-nowrap text-xs text-zinc-500">Nobody has asked for one yet.</span>
            ) : (
              requestLine.slice(0, 8).map((entry, index) => (
                <div
                  key={entry.requestId}
                  className="flex h-11 max-w-[15rem] shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] pl-1.5 pr-3.5"
                  title={`${entry.song.title} by ${entry.song.artist}, asked for by ${entry.requesterName}`}
                >
                  <Cover song={entry.song} size={32} />
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-zinc-100">
                      {index === 0 ? <span className="text-primary">Next </span> : null}
                      {entry.song.title}
                    </span>
                    <span className="block truncate text-[11px] text-zinc-400">for {entry.requesterName}</span>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <RoomRequestSheet
        open={isRequestOpen}
        onOpenChange={setIsRequestOpen}
        songs={roomSongs}
        artists={roomArtists}
        points={myPoints}
        pointsLoading={isPointsLoading}
        minPoints={ROOM_REQUEST_MIN_POINTS}
        line={requestLine}
        selfId={user?.id ?? null}
        currentSongId={currentSong?.id ?? null}
        pending={isRequestPending}
        onRequest={(song) => void handleRequestSong(song)}
        onCancel={(id) => void handleCancelRequest(id)}
      />

      <div className="min-h-0 flex-1">
        <div className="h-full max-w-3xl lg:max-w-5xl mx-auto px-4">
          <div className="h-full lg:flex lg:gap-6">
            <div
              ref={listRef}
              onScroll={handleListScroll}
              className="h-full overflow-y-auto overscroll-contain lg:flex-1"
            >
              <div className="space-y-3 pb-6 pt-4">
                {messages.map(m => {
                  const parent = m.reply_to_message_id ? messageById.get(m.reply_to_message_id) : undefined;
                  const text = m.content || m.message || '';
                  const big = isEmojiOnly(text);
                  return (
                    <RoomChatMessage
                      key={m.id}
                      name={m.room_name}
                      userId={m.user_id}
                      avatarUrl={m.user_id === MOSHA_USER_ID ? MOSHA_PFP : faces[m.user_id]?.avatar ?? null}
                      guide={m.user_id === MOSHA_USER_ID}
                      body={big ? withHdEmoji(text.replace(/\s+/g, ''), 44, m.id) : renderMessageWithCustomEmojis(text)}
                      copyText={text}
                      bigEmoji={big}
                      parent={parent ? { name: parent.room_name, text: parent.content || parent.message || '' } : null}
                      sentAt={m.created_at}
                      onReply={() => setReplyTo(m)}
                      reactions={reactionsByMessageId[m.id]}
                      myReactions={myReactionsByMessageId[m.id]}
                      onReact={(emoji) => toggleQuickReaction(m.id, emoji)}
                      isMine={!!user?.id && m.user_id === user.id}
                    />
                  );
                })}
              </div>
            </div>

            <aside className="hidden lg:flex lg:flex-col lg:w-80 lg:h-full lg:py-4 lg:gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <span>Now playing</span>
                  {currentSong && isSongCached(currentSong.id) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 text-emerald-300 px-1.5 py-0.5">
                      <HardDrive className="w-3 h-3" />
                      <span>Saved offline</span>
                    </span>
                  )}
                </div>
                {currentSong ? (
                  <div className="mt-3 flex gap-3">
                    <div className="w-12 h-12 rounded-lg bg-white/10 overflow-hidden flex-shrink-0">
                      {currentSong.coverImage ? (
                        <img
                          src={currentSong.coverImage}
                          alt={currentSong.title}
                          className="w-full h-full object-contain"
                          loading="lazy"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-zinc-100 truncate">{currentSong.title}</div>
                      <div className="text-xs text-zinc-400 truncate">{currentSong.artist}</div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-sm text-zinc-400">Loading…</div>
                )}
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4 min-h-0 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-zinc-400">Up next</div>
                  <RoomPeople
                    people={liveUsers}
                    count={onlineCount}
                    selfUserId={user?.id}
                    selfName={roomName || undefined}
                    moshaName={MOSHA_NAME}
                  />
                </div>
                <div className="mt-3 space-y-2 overflow-y-auto pr-1">
                  {upNextSongs.map(({ song, requestedBy, mixWhy }) => (
                    <div key={song.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${requestedBy ? 'border-primary/30 bg-primary/10' : 'border-white/10 bg-black/20'}`}>
                      <div className="w-9 h-9 rounded-lg bg-white/10 overflow-hidden flex-shrink-0">
                        {song.coverImage ? (
                          <img
                            src={song.coverImage}
                            alt={song.title}
                            className="w-full h-full object-contain"
                            loading="lazy"
                          />
                        ) : null}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm text-zinc-100 truncate">{song.title}</div>
                        <div className="text-xs text-zinc-400 truncate"><ArtistName name={song.artist} artistId={song.artistId} size={12} /></div>
                        {requestedBy && <div className="truncate text-[11px] font-medium text-primary">Asked for by {requestedBy}</div>}
                        {mixWhy && <div className="truncate text-[11px] text-zinc-400">DJ $huffle: {mixWhy}</div>}
                      </div>
                    </div>
                  ))}
                  {upNextSongs.length === 0 ? (
                    <div className="text-sm text-zinc-400">Lining up the next song.</div>
                  ) : null}
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>

      <div className="z-20 shrink-0 border-t border-white/10 bg-zinc-950 pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-3xl lg:max-w-5xl mx-auto px-4 py-3 space-y-2">
          {Object.keys(typingUsersById).length > 0 && (
            <div className="text-[11px] text-zinc-500 truncate">
              {Object.values(typingUsersById).join(' • ')}
            </div>
          )}
          {!replyTo && (
            <div className="text-[11px] text-zinc-400 truncate">
              Hold a message to react. Slide it right to reply.
            </div>
          )}
          {replyTo && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
              <div className="min-w-0">
                <div className="text-xs text-zinc-400">Replying to {replyTo.room_name}</div>
                <div className="text-xs text-zinc-300 truncate">
                  {renderMessageWithCustomEmojis(replyTo.content || replyTo.message || '')}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                className="text-zinc-300 hover:text-zinc-100"
                onClick={() => setReplyTo(null)}
              >
                Cancel
              </Button>
            </div>
          )}

          <div className="flex items-center gap-3">
            <div className="hidden w-28 items-center gap-2 sm:flex">
              <span className="text-xs text-zinc-400 w-10">{Math.round(volume * 100)}%</span>
              <Slider value={[volume * 100]} onValueChange={handleVolumeChange} max={100} step={1} />
            </div>

            <form onSubmit={handleSubmit} className="flex-1 flex items-center gap-2">
              <div className="relative flex-1">
                {mentionState && mentionSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 bottom-12 z-30 rounded-xl border border-white/10 bg-zinc-950/95 backdrop-blur p-1 shadow-lg">
                    {mentionSuggestions.map((name, idx) => (
                      <button
                        key={name}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                        }}
                        onClick={() => applyMentionSuggestion(name)}
                        className={[
                          'w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                          idx === mentionState.activeIndex ? 'bg-white/10 text-white' : 'hover:bg-white/5 text-zinc-200',
                        ].join(' ')}
                      >
                        <span className="truncate">@{name}</span>
                        <span className="text-xs text-zinc-500">Mention</span>
                      </button>
                    ))}
                  </div>
                )}
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={e => handleDraftChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
                  onClick={(e) => {
                    lastCursorRef.current = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
                  }}
                  onKeyUp={(e) => {
                    lastCursorRef.current = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
                  }}
                  onKeyDown={(e) => {
                    if (!mentionState || mentionSuggestions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionState(prev => {
                        if (!prev) return prev;
                        return { ...prev, activeIndex: (prev.activeIndex + 1) % mentionSuggestions.length };
                      });
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionState(prev => {
                        if (!prev) return prev;
                        return { ...prev, activeIndex: (prev.activeIndex - 1 + mentionSuggestions.length) % mentionSuggestions.length };
                      });
                      return;
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      const name = mentionSuggestions[mentionState.activeIndex];
                      if (!name) return;
                      e.preventDefault();
                      applyMentionSuggestion(name);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionState(null);
                    }
                  }}
                  placeholder="Say something..."
                  className="w-full h-11 px-3 rounded-xl bg-white/5 border border-white/10 text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-white/20"
                  disabled={isSending}
                  autoComplete="off"
                />
              </div>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="Emoji"
                    className="h-11 w-11 shrink-0 rounded-xl p-0 bg-white/5 hover:bg-white/10 text-zinc-200"
                    onClick={() => {
                      lastCursorRef.current = inputRef.current?.selectionStart ?? draftRef.current.length;
                    }}
                  >
                    <SmilePlus className="h-5 w-5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-3 bg-zinc-950 border-white/10 text-zinc-100">
                  <div className="grid grid-cols-6 gap-2">
                    {TEXT_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`Add ${emoji}`}
                        className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 transition-colors"
                        onClick={() => insertTextAtCursor(emoji)}
                      >
                        <HdEmoji emoji={emoji} size={26} />
                      </button>
                    ))}
                    {(CUSTOM_EMOJI_TOKENS as readonly string[]).map((token) => (
                      <button
                        key={token}
                        type="button"
                        className="h-10 w-10 rounded-lg bg-white/5 hover:bg-white/10 transition-colors flex items-center justify-center"
                        onClick={() => insertTextAtCursor(` ${token} `)}
                      >
                        <img
                          src={CUSTOM_EMOJI_URI_BY_TOKEN[token as (typeof CUSTOM_EMOJI_TOKENS)[number]]}
                          alt={token}
                          className="h-7 w-7"
                          loading="lazy"
                        />
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              <Button
                type="submit"
                aria-label="Send"
                className="h-11 shrink-0 gap-1.5 rounded-xl px-4 bg-zinc-100 text-zinc-950 hover:bg-white disabled:bg-white/10 disabled:text-zinc-500"
                disabled={isSending || !draft.trim()}
              >
                <SendHorizontal className="h-4 w-4" />
                <span className="hidden sm:inline">Send</span>
              </Button>
            </form>
          </div>
        </div>
      </div>

      {isNamePromptOpen && (
        <div className="fixed inset-0 z-30 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-zinc-950 p-4">
            <div className="space-y-2">
              <div className="text-base font-semibold text-zinc-100">Choose your Room name</div>
              <div className="text-sm text-zinc-400">
                This name only exists inside The Room.
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <input
                value={nameDraft}
                onChange={e => setNameDraft(e.target.value)}
                placeholder="2–20 characters"
                className="w-full h-10 px-3 rounded-lg bg-white/5 border border-white/10 text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-white/20"
                autoComplete="off"
              />
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="text-zinc-300 hover:text-zinc-100"
                  onClick={() => setIsNamePromptOpen(false)}
                >
                  Close
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="text-zinc-300 hover:text-zinc-100"
                  onClick={async () => { await exitRoomMode(); navigate('/'); }}
                >
                  Leave Room
                </Button>
                <Button
                  type="button"
                  className="bg-white text-black hover:bg-white/90"
                  onClick={() => void saveRoomName()}
                  disabled={isSavingName || normalizeRoomName(nameDraft).length < 2}
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isIdentityPromptOpen && isArtist && (
        <div className="fixed inset-0 z-30 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-zinc-950 p-4">
            <div className="space-y-2">
              <div className="text-base font-semibold text-zinc-100">Choose your Room identity</div>
              <div className="text-sm text-zinc-400">
                Switch between your verified artist name and incognito.
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 cursor-pointer">
                <input
                  type="radio"
                  name="room-identity"
                  value="artist"
                  checked={identityDraft === 'artist'}
                  onChange={() => setIdentityDraft('artist')}
                />
                <span className="flex items-center gap-2">
                  <span className="text-zinc-100">Join as Verified Artist</span>
                  <CheckCircle2 className="w-4 h-4 text-primary" />
                </span>
              </label>

              <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 cursor-pointer">
                <input
                  type="radio"
                  name="room-identity"
                  value="incognito"
                  checked={identityDraft === 'incognito'}
                  onChange={() => setIdentityDraft('incognito')}
                />
                <span className="text-zinc-100">Join as Incognito</span>
              </label>

              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="text-zinc-300 hover:text-zinc-100"
                  onClick={() => setIsIdentityPromptOpen(false)}
                >
                  Close
                </Button>
                {identityDraft === 'incognito' && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-zinc-300 hover:text-zinc-100"
                    onClick={() => {
                      const resolvedArtistName = findArtist(artistId)?.name ?? '';
                      const normalizedArtistName = normalizeRoomName(resolvedArtistName);
                      const normalizedCurrent = normalizeRoomName(roomName || '');
                      setNameDraft(
                        normalizedCurrent && normalizedCurrent !== normalizedArtistName ? normalizedCurrent : ''
                      );
                      setIsIdentityPromptOpen(false);
                      setIsNamePromptOpen(true);
                    }}
                  >
                    Edit name
                  </Button>
                )}
                <Button
                  type="button"
                  className="bg-white text-black hover:bg-white/90"
                  onClick={() => void applyArtistIdentity(identityDraft)}
                >
                  Continue
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {autoplayBlocked && (
        <div className="fixed inset-0 z-40 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-zinc-950 p-4">
            <div className="space-y-2">
              <div className="text-base font-semibold text-zinc-100">Enter The Room</div>
              <div className="text-sm text-zinc-400">
                Tap once to start the Room playlist.
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                className="text-zinc-300 hover:text-zinc-100"
                onClick={async () => { await exitRoomMode(); navigate('/'); }}
              >
                Leave
              </Button>
              <Button
                type="button"
                className="bg-white text-black hover:bg-white/90"
                onClick={handleRetryAutoplay}
              >
                Start
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


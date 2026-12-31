import { supabase } from '@/integrations/supabase/client';
import { type Artist, type Song } from '@/data/musicData';
import { liveArtists, liveSongs } from '@/lib/liveCatalog';
import { broadcastCountDelta } from '@/hooks/usePopularity';
import { announceFollow } from '@/lib/followSync';
import { songPath } from '@/lib/slugRoutes';
import { requestOnchain } from '@/lib/songDetails';
import { ATTACH_BUCKET } from '@/lib/moshaAttachments';
import { uploadPublicImage } from '@/lib/storage';
import { CENTRE_CROP, cropImage } from '@/lib/cropImage';
import { announceProfileChanged } from '@/lib/profileChanged';
import { ONE_COIN, readArtistCoin, requestArtistCoin } from '@/hooks/usePayoutWallet';

/**
 * Things Mo$ha does for a person on one tap.
 *
 * Mo$ha ends a reply with [[action:do:<op>]] or [[action:do:<op>:<arg>]]; the
 * chat pops up one question ("Play Wagwan by N3M3SIS?") and nothing happens
 * until the person taps. The job runs in src/lib/moshaJobs.ts, outside the
 * chat, so its report lands even if they keep talking. Every write goes to
 * the same tables the app's own buttons write to, under the person's own
 * session and row level security, so it can only ever touch what is theirs.
 * `check` looks first, so the question says exactly what will happen.
 */

export const MOSHA_DO_OPS = [
  'delete_duplicate_media',
  'mark_notifications_read',
  'play_song',
  'like_song',
  'follow_artist',
  'unfollow_artist',
  'create_playlist',
  'add_to_playlist',
  'save_offline',
  'share_song',
  'invite_friends',
  'remove_failed_uploads',
  'stop_release',
  'move_release',
  'manage_my_career',
  'set_career_goal',
  'stop_managing_my_career',
  'set_bio',
  'set_profile_photo',
  'request_song_token',
  'request_artist_coin',
] as const;
export type MoshaDoOp = (typeof MOSHA_DO_OPS)[number];

export function isMoshaDoOp(v: unknown): v is MoshaDoOp {
  return typeof v === 'string' && (MOSHA_DO_OPS as readonly string[]).includes(v);
}

/** What the app hands a job: the catalogue, and the player and offline hooks that only live in components. */
export interface DoCtx {
  userId: string | null;
  songs: Song[];
  artists: Artist[];
  playSong?: (song: Song) => void;
  isLiked?: (songId: string) => boolean;
  toggleLike?: (songId: string) => unknown;
  cacheSong?: (songId: string, audioUrl: string, meta?: { title?: string; artist?: string; duration?: number }) => Promise<boolean>;
  isSongCached?: (songId: string) => boolean;
  songShareUrl?: (song: Song) => string;
}

/** The catalogue as it stands: used when a job runs with nothing else to go on. */
export function baseDoCtx(): DoCtx {
  return { userId: null, songs: liveSongs(), artists: liveArtists() };
}

export interface DoChoice {
  value: string;
  label: string;
}

export interface DoCheck {
  /** Nothing to do: said instead of a question. */
  nothing?: string;
  /** The question in the pop-up. */
  question?: string;
  /** The button that does it. */
  confirm?: string;
  /** Under the question, when the question alone does not say it all. */
  note?: string;
  /** More than one match: each is its own button, and tapping one does it. */
  choices?: DoChoice[];
}

interface DoOp {
  check: (ctx: DoCtx, arg?: string) => Promise<DoCheck>;
  run: (ctx: DoCtx, arg?: string, choice?: string) => Promise<string>;
  /** What the pop-up says while it runs. */
  working: string;
  /** Query keys to refresh afterwards. */
  refresh: string[][];
}

/* ------------------------------------------------------------ helpers --- */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s?: string, max = 60) => (s ?? '').trim().slice(0, max);
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9$]+/g, ' ')
    .trim();

/** The signed-in person, from the session itself. Null for guests. */
async function sessionUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/** The most a bio holds, the same as on the profile page. */
const BIO_MAX = 500;
/** Everywhere a changed bio or picture shows. */
const PROFILE_KEYS = [['artist-public-profile'], ['artist-public-profiles']];

const SIGN_IN: DoCheck = { nothing: 'Sign in first and I can do that for you.' };

/** "wagwan by N3M3SIS" into its title and artist; a plain title stays whole. */
function splitSongArg(arg?: string): { title: string; artist: string } {
  const a = (arg ?? '').trim();
  const m = a.match(/^(.*\S)\s+by\s+(\S.*)$/i);
  return m ? { title: m[1], artist: m[2] } : { title: a, artist: '' };
}

/** The best song for what was asked: one clear winner, or up to three close ones. */
function matchSongs(pool: Song[], arg?: string): Song[] {
  const { title, artist } = splitSongArg(arg);
  const t = norm(title);
  if (!t) return [];
  const a = norm(artist);
  const seen = new Set<string>();
  const scored: Array<{ s: Song; score: number }> = [];
  for (const s of pool) {
    if (!s.audioUrl || seen.has(s.id)) continue;
    seen.add(s.id);
    const st = norm(s.title);
    const sa = norm(s.artist);
    let score = st === t ? 3 : st.startsWith(t) ? 2 : st.includes(t) ? 1 : 0;
    // "N3M3SIS wagwan" with no "by": both words somewhere in title and artist.
    if (!score && !a && t.split(' ').length > 1) {
      const words = t.split(' ');
      if (words.every((w) => `${st} ${sa}`.includes(w))) score = 1;
    }
    if (score && a) {
      if (sa === a) score += 2;
      else if (sa.includes(a) || a.includes(sa)) score += 1;
      else score = 0;
    }
    if (score) scored.push({ s, score });
  }
  scored.sort((x, y) => y.score - x.score);
  if (!scored.length) return [];
  if (scored.length === 1 || scored[0].score > scored[1].score) return [scored[0].s];
  return scored.filter((x) => x.score === scored[0].score).slice(0, 3).map((x) => x.s);
}

function matchArtists(pool: Artist[], arg?: string): Artist[] {
  const t = norm(arg ?? '');
  if (!t) return [];
  const seen = new Set<string>();
  const scored: Array<{ a: Artist; score: number }> = [];
  for (const a of pool) {
    if (!a.name || seen.has(a.id)) continue;
    seen.add(a.id);
    const n = norm(a.name);
    const score = n === t ? 3 : n.startsWith(t) ? 2 : n.includes(t) || t.includes(n) ? 1 : 0;
    if (score) scored.push({ a, score });
  }
  scored.sort((x, y) => y.score - x.score);
  if (!scored.length) return [];
  if (scored.length === 1 || scored[0].score > scored[1].score) return [scored[0].a];
  return scored.filter((x) => x.score === scored[0].score).slice(0, 3).map((x) => x.a);
}

const songLabel = (s: Song) => `${s.title} by ${s.artist}`;

/** A check for any job about one song: not found, which one, or the question. */
function songQuestion(ctx: DoCtx, arg: string | undefined, ask: (s: Song) => DoCheck): DoCheck {
  const found = matchSongs(ctx.songs, arg);
  if (!found.length) return { nothing: `I could not find "${clip(splitSongArg(arg).title)}" on $ongChainn.` };
  if (found.length > 1) return { question: 'Which one?', choices: found.map((s) => ({ value: s.id, label: songLabel(s) })) };
  return ask(found[0]);
}

function songFor(ctx: DoCtx, arg?: string, choice?: string): Song {
  const s = choice ? ctx.songs.find((x) => x.id === choice) : matchSongs(ctx.songs, arg)[0];
  if (!s) throw new Error('I could not find that song any more.');
  return s;
}

function artistQuestion(ctx: DoCtx, arg: string | undefined, ask: (a: Artist) => Promise<DoCheck>): Promise<DoCheck> {
  const found = matchArtists(ctx.artists, arg);
  if (!found.length) return Promise.resolve({ nothing: `I could not find an artist called "${clip(arg)}".` });
  if (found.length > 1) return Promise.resolve({ question: 'Which artist?', choices: found.map((a) => ({ value: a.id, label: a.name })) });
  return ask(found[0]);
}

function artistFor(ctx: DoCtx, arg?: string, choice?: string): Artist {
  const a = choice ? ctx.artists.find((x) => x.id === choice) : matchArtists(ctx.artists, arg)[0];
  if (!a) throw new Error('I could not find that artist any more.');
  return a;
}

async function artistIdOf(uid: string): Promise<string | null> {
  const { data, error } = await supabase.from('artist_accounts' as never).select('artist_id').eq('user_id', uid).maybeSingle();
  if (error) throw new Error('I could not check your account. Try again in a moment.');
  return (data as unknown as { artist_id: string } | null)?.artist_id ?? null;
}

/** Why a token cannot be asked for yet, with the way round it, or null when it can. */
async function tokenBlocker(uid: string): Promise<string | null> {
  const artistId = await artistIdOf(uid);
  if (!artistId) return 'Tokens are for artists. Open your Studio and put a song out first.';
  const { data: adult } = await supabase.rpc('is_adult' as never, { uid } as never);
  if (adult !== true) return 'You need to be 18 to have a token. If we never asked your date of birth, open your Studio and tap your coin step to add it.';
  const { data, error } = await supabase.from('artist_wallets' as never).select('wallet_address').eq('owner_artist_id', artistId).maybeSingle();
  if (error) throw new Error('I could not check your payout wallet. Try again in a moment.');
  if (!(data as unknown as { wallet_address: string | null } | null)?.wallet_address) {
    return 'First set where you get paid: Studio, step 2, "Pay me at this wallet". The token pays that wallet. Then ask me again and I will send it.';
  }
  return null;
}

/** Their live songs with no token and no request yet. */
async function songsWithoutToken(uid: string): Promise<Array<{ id: string; title: string }>> {
  const { data, error } = await supabase
    .from('songs')
    .select('id, title, distribution, onchain_requested_at' as never)
    .eq('owner_id' as never, uid)
    .eq('status' as never, 'published')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error('I could not read your songs. Try again in a moment.');
  const songs = data as unknown as Array<{ id: string; title: string | null; distribution: string | null; onchain_requested_at: string | null }>;
  const ids = songs.map((s) => s.id);
  if (!ids.length) return [];
  const [own, zora] = await Promise.all([
    supabase.from('chain_tokens' as never).select('ref_id').eq('kind', 'song').neq('status', 'failed').in('ref_id', ids),
    supabase.from('song_coins' as never).select('song_id').eq('mint_status', 'minted').in('song_id', ids),
  ]);
  if (own.error || zora.error) throw new Error('I could not check your tokens. Try again in a moment.');
  const taken = new Set([
    ...(own.data as unknown as Array<{ ref_id: string }>).map((r) => r.ref_id),
    ...(zora.data as unknown as Array<{ song_id: string }>).map((r) => r.song_id),
  ]);
  return songs.filter((s) => s.title && !taken.has(s.id) && s.distribution !== 'onchain' && !s.onchain_requested_at).map((s) => ({ id: s.id, title: s.title as string }));
}

async function follows(uid: string, artistId: string): Promise<boolean> {
  const { data } = await supabase.from('liked_artists').select('id').eq('user_id', uid).eq('artist_id', artistId).maybeSingle();
  return !!data;
}

type PlaylistRow = { id: string; name: string };

async function myPlaylists(uid: string): Promise<PlaylistRow[]> {
  const { data } = await supabase.from('playlists').select('id, name').eq('user_id', uid);
  return (data ?? []) as PlaylistRow[];
}

function findPlaylist(list: PlaylistRow[], name: string): PlaylistRow | undefined {
  const n = norm(name);
  return list.find((p) => norm(p.name) === n) ?? list.find((p) => norm(p.name).includes(n) || n.includes(norm(p.name)));
}

/** "wagwan|Late nights" into the song and the playlist. */
function splitPlaylistArg(arg?: string): { song: string; playlist: string } {
  const a = (arg ?? '').trim();
  const i = a.lastIndexOf('|');
  return i < 0 ? { song: a, playlist: '' } : { song: a.slice(0, i).trim(), playlist: a.slice(i + 1).trim().slice(0, 80) };
}

async function createPlaylistRow(uid: string, name: string): Promise<PlaylistRow> {
  const { data, error } = await supabase
    .from('playlists')
    .insert({ user_id: uid, name, is_public: false, description: null } as never)
    .select('id, name')
    .maybeSingle();
  if (error || !data) throw new Error('That playlist could not be made. Try again in a moment.');
  return data as PlaylistRow;
}

/** Hand a link to the phone's share sheet, or copy it where there is none. */
async function shareOrCopy(title: string, text: string, url: string): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return 'Shared.';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'Okay, not shared.';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return `Link copied: ${url}`;
  } catch {
    return `Here is the link: ${url}`;
  }
}

type Tidy = { groups: number; deleted: number; hidden: number };

async function tidy(apply: boolean): Promise<Tidy> {
  const { data, error } = await supabase.rpc('tidy_my_duplicate_media' as never, { p_apply: apply } as never);
  if (error) throw error;
  return data as unknown as Tidy;
}

/** Records that never got their file: stuck at uploading, no audio, over an hour old. Never anything with music in it. */
function failedUploads(uid: string) {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  return { hourAgo, uid };
}

/* ---------------------------------------------------------------- ops --- */

/* ------------------------------------------------------- release timing --- */

interface OwnRecord {
  id: string;
  title: string | null;
  status: string;
  release_id: string | null;
  release_at: string | null;
}

interface RecordGroup {
  key: string;
  label: string;
  ids: string[];
  scheduled: boolean;
}

/**
 * The person's own records a release job acts on (founder, 15 Sep 2026: an
 * artist asked Mo$ha to push her release and nothing could). Every track of a
 * release whose title matches, or else the songs whose title matches, grouped
 * so a question can offer each release as one choice. Nothing named means the
 * releases still ahead.
 */
async function ownRecordsFor(uid: string, arg: string | undefined, statuses: string[]): Promise<RecordGroup[]> {
  const want = norm(arg ?? '');
  const { data } = await supabase
    .from('songs')
    .select('id, title, status, release_id, release_at')
    .eq('owner_id', uid)
    .in('status', statuses);
  const rows = (data ?? []) as unknown as OwnRecord[];
  if (!rows.length) return [];
  const releaseIds = [...new Set(rows.map((r) => r.release_id).filter(Boolean))] as string[];
  const { data: rel } = releaseIds.length
    ? await supabase.from('releases' as never).select('id, title').in('id' as never, releaseIds as never)
    : { data: [] };
  const relTitle = new Map(((rel ?? []) as Array<{ id: string; title: string }>).map((r) => [r.id, r.title]));
  const future = (r: OwnRecord) => !!r.release_at && Date.parse(r.release_at) > Date.now();

  const groups: RecordGroup[] = [];
  for (const [rid, title] of relTitle) {
    if (want && !norm(title).includes(want)) continue;
    const tracks = rows.filter((r) => r.release_id === rid);
    groups.push({ key: `r:${rid}`, label: `${title} (${plural(tracks.length, 'track')})`, ids: tracks.map((t) => t.id), scheduled: tracks.some(future) });
  }
  if (want && !groups.length) {
    for (const r of rows) {
      if (!norm(r.title ?? '').includes(want)) continue;
      groups.push({ key: `s:${r.id}`, label: r.title || 'Untitled', ids: [r.id], scheduled: future(r) });
    }
  }
  if (!want) {
    const ahead = groups.filter((g) => g.scheduled);
    for (const r of rows) {
      if (!r.release_id && future(r)) ahead.push({ key: `s:${r.id}`, label: r.title || 'Untitled', ids: [r.id], scheduled: true });
    }
    return ahead.slice(0, 5);
  }
  return groups.slice(0, 5);
}

/** "23:00", "11pm", "2026-09-16 23:00": a moment on the person's own clock. A time of day already past means tomorrow. */
function parseWhen(raw: string | undefined): Date | null {
  const t = (raw ?? '').trim().toLowerCase().replace(/\s*today$/, '');
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) {
    const full = new Date(t.replace(' ', 'T'));
    return Number.isNaN(full.getTime()) ? null : full;
  }
  const m = t.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  const d = new Date();
  d.setHours(h, min, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d;
}

const whenLabel = (d: Date) =>
  d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "Mind of a menace|11pm": what, then when. A bare time moves whatever is scheduled. */
function splitMoveArg(arg?: string): { what: string; when: string } {
  const a = (arg ?? '').trim();
  const cut = a.lastIndexOf('|');
  return cut >= 0 ? { what: a.slice(0, cut).trim(), when: a.slice(cut + 1).trim() } : { what: '', when: a };
}

async function stopIds(ids: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('stop_release' as never, { p_song_ids: ids } as never);
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

async function releaseIds(ids: string[], at: Date | null): Promise<number> {
  const { data, error } = await supabase.rpc('release_held' as never, { p_song_ids: ids, p_release_at: at ? at.toISOString() : null } as never);
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/* ------------------------------------------------------------- career --- */

interface CareerPlan {
  active: boolean;
  goals: string[];
}

/** mosha_career is newer than the generated types. Row level security keeps every call to the person's own row. */
const careerTable = () => (supabase as unknown as { from: (t: string) => any }).from('mosha_career');

async function careerPlan(uid: string): Promise<CareerPlan | null> {
  const { data } = await careerTable().select('active, goals').eq('user_id', uid).maybeSingle();
  return (data as CareerPlan | null) ?? null;
}

/** Newest goal last, five at most, no repeats. */
function withGoal(goals: string[], goal: string): string[] {
  if (!goal) return goals;
  const kept = goals.filter((g) => norm(g) !== norm(goal));
  return [...kept, goal].slice(-5);
}

const OPS: Record<MoshaDoOp, DoOp> = {
  delete_duplicate_media: {
    check: async () => {
      const t = await tidy(false);
      if (!t.deleted && !t.hidden) return { nothing: 'No duplicates in your gallery or your world. All clean.' };
      if (!t.deleted) {
        return {
          question: `Hide ${plural(t.hidden, 'duplicate')} from your gallery now?`,
          confirm: 'Hide them',
          note: 'Your world still uses them, so they come off the gallery instead of being deleted.',
        };
      }
      return {
        question: `Delete ${plural(t.deleted, 'duplicate')} now?`,
        confirm: 'Delete now',
        note: t.hidden
          ? `${plural(t.hidden, 'more copy', 'more copies')} ${t.hidden === 1 ? 'is' : 'are'} used in your world, so ${t.hidden === 1 ? 'it comes' : 'they come'} off the gallery instead.`
          : 'One of each stays. Nothing your world uses is touched.',
      };
    },
    run: async () => {
      const t = await tidy(true);
      const parts = [t.deleted ? `${plural(t.deleted, 'duplicate')} deleted` : '', t.hidden ? `${plural(t.hidden, 'copy', 'copies')} taken off your gallery` : ''].filter(Boolean);
      return parts.length ? `Done. ${parts.join(', ')}.` : 'Nothing left to tidy.';
    },
    working: 'Deleting duplicates',
    refresh: [['my_media'], ['artist_gallery']],
  },

  mark_notifications_read: {
    check: async () => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', uid)
        .eq('is_read', false);
      if (!count) return { nothing: 'No unread notifications.' };
      return { question: `Mark ${plural(count, 'notification')} read?`, confirm: 'Mark read' };
    },
    run: async () => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true, seen_at: new Date().toISOString() } as never)
        .eq('user_id', uid)
        .eq('is_read', false);
      if (error) throw error;
      return 'Done. Every notification is read.';
    },
    working: 'Marking them read',
    refresh: [['notifications'], ['unread-notifications']],
  },

  play_song: {
    check: async (ctx, arg) => {
      if (!ctx.playSong) return { nothing: 'Sign in and open the app, then ask me again and I will put it on.' };
      return songQuestion(ctx, arg, (s) => ({ question: `Play "${s.title}" by ${s.artist}?`, confirm: 'Play' }));
    },
    run: async (ctx, arg, choice) => {
      if (!ctx.playSong) throw new Error('The player is not open here.');
      const s = songFor(ctx, arg, choice);
      ctx.playSong(s);
      return `Playing "${s.title}" by ${s.artist}.`;
    },
    working: 'Putting it on',
    refresh: [],
  },

  like_song: {
    check: async (ctx, arg) => {
      if (!(await sessionUserId())) return SIGN_IN;
      return songQuestion(ctx, arg, (s) =>
        ctx.isLiked?.(s.id)
          ? { nothing: `"${s.title}" is already in your likes.` }
          : { question: `Save "${s.title}" by ${s.artist} to your likes?`, confirm: 'Save it' },
      );
    },
    run: async (ctx, arg, choice) => {
      const s = songFor(ctx, arg, choice);
      if (ctx.isLiked?.(s.id)) return `"${s.title}" is already in your likes.`;
      if (ctx.toggleLike) {
        await ctx.toggleLike(s.id);
      } else {
        const uid = await sessionUserId();
        if (!uid) throw new Error('Sign in first.');
        const { error } = await supabase.from('liked_songs').insert({ user_id: uid, song_id: s.id } as never);
        if (error) throw new Error('That did not save. Try again in a moment.');
        broadcastCountDelta('like', { songId: s.id, delta: 1 });
      }
      return `Saved "${s.title}" to your likes.`;
    },
    working: 'Saving it',
    refresh: [['song-popularity']],
  },

  follow_artist: {
    check: async (ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      return artistQuestion(ctx, arg, async (a) =>
        (await follows(uid, a.id)) ? { nothing: `You already follow ${a.name}.` } : { question: `Follow ${a.name}?`, confirm: 'Follow' },
      );
    },
    run: async (ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const a = artistFor(ctx, arg, choice);
      if (await follows(uid, a.id)) return `You already follow ${a.name}.`;
      const { error } = await supabase.from('liked_artists').insert({ user_id: uid, artist_id: a.id } as never);
      if (error) throw new Error('That follow did not save. Try again in a moment.');
      // The same feed post the Follow button makes.
      await supabase.from('social_posts').insert({
        user_id: uid,
        post_type: 'artist_follow',
        artist_id: a.id,
        metadata: { artist_id: a.id, action: 'followed' },
        visibility: 'public',
      } as never);
      broadcastCountDelta('follow', { artistId: a.id, delta: 1 });
      announceFollow({ userId: uid, artistId: a.id, following: true });
      return `You follow ${a.name} now. You hear first when they drop.`;
    },
    working: 'Following',
    refresh: [['artist-follower-counts']],
  },

  unfollow_artist: {
    check: async (ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      return artistQuestion(ctx, arg, async (a) =>
        (await follows(uid, a.id)) ? { question: `Unfollow ${a.name}?`, confirm: 'Unfollow' } : { nothing: `You do not follow ${a.name}.` },
      );
    },
    run: async (ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const a = artistFor(ctx, arg, choice);
      if (!(await follows(uid, a.id))) return `You do not follow ${a.name}.`;
      const { error } = await supabase.from('liked_artists').delete().eq('user_id', uid).eq('artist_id', a.id);
      if (error) throw new Error('That did not go through. Try again in a moment.');
      broadcastCountDelta('follow', { artistId: a.id, delta: -1 });
      announceFollow({ userId: uid, artistId: a.id, following: false });
      return `You no longer follow ${a.name}.`;
    },
    working: 'Unfollowing',
    refresh: [['artist-follower-counts']],
  },

  create_playlist: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const name = clip(arg, 80);
      if (!name) return { nothing: 'Tell me what to call the playlist and I will make it.' };
      const existing = (await myPlaylists(uid)).find((p) => norm(p.name) === norm(name));
      if (existing) return { nothing: `You already have a playlist called "${existing.name}".` };
      return { question: `Make a playlist called "${name}"?`, confirm: 'Make it', note: 'It starts private. You can share it any time.' };
    },
    run: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const name = clip(arg, 80);
      if (!name) throw new Error('A playlist needs a name.');
      const existing = (await myPlaylists(uid)).find((p) => norm(p.name) === norm(name));
      if (existing) return `You already have a playlist called "${existing.name}".`;
      const made = await createPlaylistRow(uid, name);
      return `Made your playlist "${made.name}". Ask me to add songs to it.`;
    },
    working: 'Making it',
    refresh: [],
  },

  add_to_playlist: {
    check: async (ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const { song, playlist } = splitPlaylistArg(arg);
      if (!song || !playlist) return { nothing: 'Tell me the song and which playlist it goes in.' };
      const found = matchSongs(ctx.songs, song);
      if (!found.length) return { nothing: `I could not find "${clip(splitSongArg(song).title)}" on $ongChainn.` };
      const pl = findPlaylist(await myPlaylists(uid), playlist);
      if (found.length > 1) {
        return {
          question: pl ? `Which one goes in "${pl.name}"?` : `Which one? I will make "${playlist}" for it.`,
          choices: found.map((s) => ({ value: s.id, label: songLabel(s) })),
        };
      }
      const s = found[0];
      if (!pl) return { question: `Make "${playlist}" and add "${s.title}" to it?`, confirm: 'Make and add' };
      const { data: already } = await supabase.from('playlist_songs').select('id').eq('playlist_id', pl.id).eq('song_id', s.id).maybeSingle();
      if (already) return { nothing: `"${s.title}" is already in "${pl.name}".` };
      return { question: `Add "${s.title}" to "${pl.name}"?`, confirm: 'Add it' };
    },
    run: async (ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const { song, playlist } = splitPlaylistArg(arg);
      const s = songFor(ctx, song, choice);
      const pl = findPlaylist(await myPlaylists(uid), playlist) ?? (await createPlaylistRow(uid, playlist));
      const { data: existing } = await supabase.from('playlist_songs').select('song_id').eq('playlist_id', pl.id);
      const ids = ((existing ?? []) as Array<{ song_id: string }>).map((r) => r.song_id);
      if (ids.includes(s.id)) return `"${s.title}" is already in "${pl.name}".`;
      const { error } = await supabase.from('playlist_songs').insert({ playlist_id: pl.id, song_id: s.id, position: ids.length } as never);
      if (error) throw new Error('That song could not be added. Try again in a moment.');
      return `Added "${s.title}" to "${pl.name}".`;
    },
    working: 'Adding it',
    refresh: [],
  },

  save_offline: {
    check: async (ctx, arg) =>
      songQuestion(ctx, arg, (s) =>
        ctx.isSongCached?.(s.id)
          ? { nothing: `"${s.title}" is already saved. It plays without internet.` }
          : { question: `Save "${s.title}" to play without internet?`, confirm: 'Save offline' },
      ),
    run: async (ctx, arg, choice) => {
      const s = songFor(ctx, arg, choice);
      if (ctx.isSongCached?.(s.id)) return `"${s.title}" is already saved for offline.`;
      const ok = ctx.cacheSong ? await ctx.cacheSong(s.id, s.audioUrl, { title: s.title, artist: s.artist, duration: s.duration }) : false;
      if (!ok) throw new Error('Saving for offline works in the installed app. Install it from the menu, then ask me again.');
      return `Saving "${s.title}" now. Once it is in, it plays without internet.`;
    },
    working: 'Saving it for offline',
    refresh: [],
  },

  share_song: {
    check: async (ctx, arg) => songQuestion(ctx, arg, (s) => ({ question: `Share "${s.title}" by ${s.artist}?`, confirm: 'Share' })),
    run: async (ctx, arg, choice) => {
      const s = songFor(ctx, arg, choice);
      const url = ctx.songShareUrl ? ctx.songShareUrl(s) : `${window.location.origin}${songPath(s)}`;
      return shareOrCopy(`${s.title} by ${s.artist}`, `"${s.title}" by ${s.artist} on $ongChainn`, url);
    },
    working: 'Getting the link',
    refresh: [],
  },

  invite_friends: {
    check: async () => {
      if (!(await sessionUserId())) return SIGN_IN;
      return {
        question: 'Share your invite link?',
        confirm: 'Share it',
        note: 'You get 100 points for every friend who joins, and they start with 50.',
      };
    },
    run: async () => {
      if (!(await sessionUserId())) throw new Error('Sign in first.');
      const { data, error } = await supabase.rpc('get_or_create_my_referral_code');
      const code = typeof data === 'string' ? data : null;
      if (error || !code) throw new Error('Your invite link is not ready. Try again in a moment.');
      const url = `${window.location.origin}/?ref=${code}`;
      return shareOrCopy(
        'Join $ongChainn',
        'Music straight from the artists who made it. Use my invite and we both start with points.',
        url,
      );
    },
    working: 'Getting your link',
    refresh: [],
  },

  remove_failed_uploads: {
    check: async () => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const { hourAgo } = failedUploads(uid);
      const { data } = await supabase
        .from('songs')
        .select('id, title')
        .eq('owner_id', uid)
        .eq('status', 'uploading')
        .is('audio_url', null)
        .lt('created_at', hourAgo);
      const rows = (data ?? []) as Array<{ id: string; title: string | null }>;
      if (!rows.length) return { nothing: 'No failed uploads. Everything you sent has its music in.' };
      const names = rows.slice(0, 3).map((r) => `"${r.title || 'Untitled'}"`).join(', ');
      return {
        question: `Remove ${plural(rows.length, 'upload')} that never got its music?`,
        confirm: 'Remove them',
        note: `${names}${rows.length > 3 ? ' and more' : ''}. Nothing with music in it is touched.`,
      };
    },
    run: async () => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const { hourAgo } = failedUploads(uid);
      const { data, error } = await supabase
        .from('songs')
        .delete()
        .eq('owner_id', uid)
        .eq('status', 'uploading')
        .is('audio_url', null)
        .lt('created_at', hourAgo)
        .select('id');
      if (error) throw new Error('Those could not be removed. Try again in a moment.');
      const n = (data ?? []).length;
      return n ? `Done. ${plural(n, 'failed upload')} removed.` : 'Nothing left to remove.';
    },
    working: 'Removing them',
    refresh: [['artist_releases']],
  },

  stop_release: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const groups = await ownRecordsFor(uid, arg, ['published']);
      if (!groups.length) {
        return { nothing: arg ? `I could not find a live or scheduled release of yours called "${clip(arg)}".` : 'You have nothing scheduled right now.' };
      }
      if (groups.length > 1) return { question: 'Which one do you want to stop?', choices: groups.map((g) => ({ value: g.key, label: g.label })) };
      const g = groups[0];
      return {
        question: g.scheduled ? `Stop "${g.label}" from going out?` : `Take "${g.label}" down?`,
        confirm: g.scheduled ? 'Stop the release' : 'Take it down',
        note: 'It stays in your Studio with everything on it, and you can release it again whenever you like.',
      };
    },
    run: async (_ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const groups = await ownRecordsFor(uid, arg, ['published']);
      const g = (choice ? groups.find((x) => x.key === choice) : groups[0]) ?? null;
      if (!g) throw new Error('That release is not live or scheduled any more.');
      const n = await stopIds(g.ids);
      return `Done. "${g.label}" is held back (${plural(n, 'track')}). Nothing goes out until you release it again from your Studio, or ask me.`;
    },
    working: 'Stopping the release',
    refresh: [['artist_releases'], ['published-catalog']],
  },

  move_release: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const { what, when } = splitMoveArg(arg);
      const at = parseWhen(when);
      if (!at) return { nothing: 'Tell me the new time, like 11pm or 2026-09-16 21:00.' };
      const groups = await ownRecordsFor(uid, what || undefined, ['published', 'held']);
      if (!groups.length) return { nothing: what ? `I could not find a release of yours called "${clip(what)}".` : 'You have nothing scheduled to move.' };
      if (groups.length > 1) return { question: `Which one goes out ${whenLabel(at)}?`, choices: groups.map((g) => ({ value: g.key, label: g.label })) };
      return {
        question: `Move "${groups[0].label}" to ${whenLabel(at)}?`,
        confirm: 'Move it',
        note: 'Only you can see it until then, and your followers hear about it at that moment.',
      };
    },
    run: async (_ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const { what, when } = splitMoveArg(arg);
      const at = parseWhen(when);
      if (!at) throw new Error('That time did not make sense. Tell me again, like 11pm.');
      const groups = await ownRecordsFor(uid, what || undefined, ['published', 'held']);
      const g = (choice ? groups.find((x) => x.key === choice) : groups[0]) ?? null;
      if (!g) throw new Error('That release could not be found any more.');
      // Held first, so nothing is public in between, then out at the new time.
      const { data: live } = await supabase.from('songs').select('id').in('id', g.ids).eq('status', 'published');
      const liveIds = ((live ?? []) as Array<{ id: string }>).map((r) => r.id);
      if (liveIds.length) await stopIds(liveIds);
      const n = await releaseIds(g.ids, at);
      return `Done. "${g.label}" now goes out ${whenLabel(at)} (${plural(n, 'track')}).`;
    },
    working: 'Moving the release',
    refresh: [['artist_releases'], ['published-catalog']],
  },

  manage_my_career: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const plan = await careerPlan(uid);
      const goal = clip(arg, 120);
      if (plan?.active && !goal) return { nothing: 'I am already managing your career. Ask me for this week\'s plan.' };
      return {
        question: plan?.active ? `Add "${goal}" to your goals?` : 'Want me to manage your career?',
        confirm: plan?.active ? 'Add it' : 'Yes, manage me',
        note: plan?.active
          ? undefined
          : `I keep your goals, plan your releases with you and check in every Monday with your real numbers.${goal ? ` First goal: ${goal}.` : ''} Say stop any time.`,
      };
    },
    run: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const plan = await careerPlan(uid);
      const goal = clip(arg, 120);
      const goals = withGoal(plan?.active ? plan.goals : plan?.goals ?? [], goal);
      const { error } = await careerTable().upsert({
        user_id: uid,
        active: true,
        goals,
        ...(plan?.active ? {} : { started_at: new Date().toISOString(), stopped_at: null }),
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error('That did not save. Try again in a moment.');
      if (plan?.active) return `Done. "${goal}" is on your goals.`;
      return goals.length
        ? `Done. I am your manager now. Goal one: ${goals[0]}. Ask me for this week's plan.`
        : 'Done. I am your manager now. Tell me what you want this year to look like and I will plan it with you.';
    },
    working: 'Setting it up',
    refresh: [['mosha_career']],
  },

  set_career_goal: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const goal = clip(arg, 120);
      if (!goal) return { nothing: 'Tell me the goal in a few words and I will keep it.' };
      const plan = await careerPlan(uid);
      return {
        question: plan?.active ? `Keep "${goal}" as a goal?` : `Keep "${goal}" as your goal and let me manage your career?`,
        confirm: 'Keep it',
        note: (plan?.goals.length ?? 0) >= 5 ? `You have five goals, so "${plan!.goals[0]}" makes way.` : undefined,
      };
    },
    run: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const goal = clip(arg, 120);
      if (!goal) throw new Error('Tell me the goal in a few words.');
      const plan = await careerPlan(uid);
      const { error } = await careerTable().upsert({
        user_id: uid,
        active: true,
        goals: withGoal(plan?.goals ?? [], goal),
        ...(plan?.active ? {} : { started_at: new Date().toISOString(), stopped_at: null }),
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error('That did not save. Try again in a moment.');
      return `Done. "${goal}" is on your goals.`;
    },
    working: 'Keeping it',
    refresh: [['mosha_career']],
  },

  stop_managing_my_career: {
    check: async () => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const plan = await careerPlan(uid);
      if (!plan?.active) return { nothing: 'I am not managing your career right now. Say the word if you want me to.' };
      return {
        question: 'Stop managing your career?',
        confirm: 'Stop',
        note: 'No more Monday check-ins. Your goals are kept in case you want me back.',
      };
    },
    run: async () => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const { error } = await careerTable()
        .update({ active: false, stopped_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', uid);
      if (error) throw new Error('That did not save. Try again in a moment.');
      return 'Done. I have stepped back. Ask me any time and I will pick it up where we left it.';
    },
    working: 'Stepping back',
    refresh: [['mosha_career']],
  },

  // Tokens. Mo$ha files the request; the founder reviews it and signs the launch.
  request_song_token: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const blocked = await tokenBlocker(uid);
      if (blocked) return { nothing: blocked };
      const songs = await songsWithoutToken(uid);
      if (!songs.length) return { nothing: 'None of your live songs is waiting for a token. Put a song out first, or check the ones already asked for in your Studio.' };
      const t = norm(splitSongArg(arg).title);
      const exact = songs.filter((s) => norm(s.title) === t);
      const found = !t ? songs : exact.length ? exact : songs.filter((s) => norm(s.title).includes(t));
      if (!found.length) return { nothing: `I could not find a live song of yours called "${clip(arg)}" that can still get a token. One song has one token.` };
      const note = 'The founder reviews it and launches it on Base. A token is permanent: one song, one token, and the name cannot be changed. Fans may pay for it and its price can fall to nothing.';
      if (found.length > 1) return { question: 'Which song do you want a token for?', note, choices: found.slice(0, 6).map((s) => ({ value: s.id, label: s.title })) };
      return { question: `Ask for a token for "${found[0].title}"?`, confirm: 'Yes, ask for it', note };
    },
    run: async (_ctx, arg, choice) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const blocked = await tokenBlocker(uid);
      if (blocked) throw new Error(blocked);
      const songs = await songsWithoutToken(uid);
      const t = norm(splitSongArg(arg).title);
      const song = choice ? songs.find((s) => s.id === choice) : songs.find((s) => norm(s.title) === t) ?? songs.find((s) => !!t && norm(s.title).includes(t)) ?? (songs.length === 1 ? songs[0] : undefined);
      if (!song) throw new Error('That song cannot get a token any more.');
      await requestOnchain(song.id);
      return `Your request for "${song.title}" is in. The founder reviews it and you get a message when it is live.`;
    },
    working: 'Sending your request',
    refresh: [['artist_releases']],
  },

  set_bio: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const bio = (arg ?? '').trim();
      if (!bio) return { nothing: 'Send me the bio you want and I will put it up.' };
      if (bio.length > BIO_MAX) return { nothing: `That bio is ${bio.length} characters and a profile holds ${BIO_MAX}. Send me a shorter one and I will put it up.` };
      const { data, error } = await supabase.from('audience_profiles').select('bio').eq('user_id', uid).maybeSingle();
      if (error) throw error;
      const now = (data?.bio ?? '').trim();
      if (now === bio) return { nothing: 'That bio is already on your profile.' };
      return { question: now ? 'Swap your bio for this one?' : 'Put this bio on your profile?', confirm: 'Put it up', note: bio };
    },
    run: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) throw new Error('Sign in first.');
      const bio = (arg ?? '').trim();
      if (!bio || bio.length > BIO_MAX) throw new Error('That bio does not fit. Send it to me again.');
      const { data, error } = await supabase.from('audience_profiles').update({ bio }).eq('user_id', uid).select('bio');
      // No row back means nothing was written, and that is never called done.
      if (error || data?.[0]?.bio !== bio) throw new Error('Your bio did not save. Try again in a moment.');
      announceProfileChanged();
      return 'Done. Your bio is on your profile.';
    },
    working: 'Putting your bio up',
    refresh: PROFILE_KEYS,
  },

  set_profile_photo: {
    check: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      if (!arg?.startsWith(`${uid}/`)) return { nothing: 'Send me the picture here with the paperclip and I will put it up.' };
      return {
        question: 'Make this your profile picture?',
        confirm: 'Use it',
        note: `${arg.split('/').pop()}. It is cut square from the middle. To choose the part yourself, tap your picture on your profile.`,
      };
    },
    run: async (_ctx, arg) => {
      const uid = await sessionUserId();
      if (!uid || !arg?.startsWith(`${uid}/`)) throw new Error('Send me the picture again and I will put it up.');
      const { data: blob, error: readError } = await supabase.storage.from(ATTACH_BUCKET).download(arg);
      if (readError || !blob) throw new Error('I could not open that picture. Send it to me again.');
      const file = await cropImage(blob, CENTRE_CROP, { outputWidth: 1024, mime: 'image/webp', quality: 0.9, fileName: 'avatar.webp' });
      const url = await uploadPublicImage({ bucket: 'avaters', userId: uid, file });
      const { data, error } = await supabase.from('audience_profiles').update({ avatar_url: url }).eq('user_id', uid).select('avatar_url');
      if (error || data?.[0]?.avatar_url !== url) throw new Error('Your picture did not save. Try again in a moment.');
      announceProfileChanged();
      return 'Done. That is your profile picture now.';
    },
    working: 'Putting your picture up',
    refresh: PROFILE_KEYS,
  },

  request_artist_coin: {
    check: async () => {
      const uid = await sessionUserId();
      if (!uid) return SIGN_IN;
      const blocked = await tokenBlocker(uid);
      if (blocked) return { nothing: blocked };
      const coin = await readArtistCoin((await artistIdOf(uid)) as string);
      if (coin.state === 'live') return { nothing: `You already have your artist coin${coin.symbol ? `, $${coin.symbol}` : ''}. One artist has one artist coin, so I cannot ask for a second. I can ask for a token for one of your songs instead.` };
      if (coin.state === 'asked') return { nothing: 'Your artist coin is already with the founder. You get a message when it is live.' };
      return {
        question: 'Ask for your one artist coin?',
        confirm: 'I understand, ask for it',
        note: `${ONE_COIN} If you already launched one somewhere else, stop here and message the founder. Nobody can promise what it will be worth.`,
      };
    },
    run: async () => {
      await requestArtistCoin();
      return 'Your request is in. The founder reviews it, launches it, and you get a message when it is live.';
    },
    working: 'Sending your request',
    refresh: [['my-artist-coin'], ['payout-wallet']],
  },
};

export function moshaDo(op: MoshaDoOp): DoOp {
  return OPS[op];
}

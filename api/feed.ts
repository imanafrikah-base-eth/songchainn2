// SONGCHAINN's public song feed and single-song embed player, one function (Vercel's
// function cap). Built 10 Dec 2026 so Sparkz (the SONGCHAINN Hearth) and other systems can
// play SONGCHAINN music, with every play pointing back at songchainn.com.
//
//   /feed.json                       every published song           (JSON)
//   /feed/<artist-slug>.json         one artist: their profile and songs (JSON)
//   /feed/artists.json               every artist's profile         (JSON)
//   /feed/signal.json                what is going on right now: today's top 10 and the latest moments (JSON)
//   /embed/<artist-slug>/<song-slug> a one-song player page, safe to put in an iframe
//                                    (?autoplay=1 starts the song; the iframe needs allow="autoplay")
//   POST /feed/play                  a song was listened to outside the app: counts one stream.
//                                    {"song":"<id from the feed>","player":"<your player>"} after 30 seconds heard.
//                                    Every player of SONGCHAINN music reports here (IMan, 14 Dec).
//
// Licence (IMan, 10 Dec): anyone streaming SONGCHAINN music in their own system must hold
// at least LICENCE_MIN_TOKENS of that song's coin. The feed states the rule; the player does
// not check wallets yet, because song coins are not live yet and a wallet proof is needed.

import { createHash } from "node:crypto";
import { FOUNDING_BIOS } from "./_founding-bios.js";

const SITE = "https://songchainn.com";
const LOGO = `${SITE}/songchainn-logo.webp`;
// IMan, 10 Dec: 10,000 tokens of the song's coin (about 4 US cents at launch price).
// IMan and Zaal stream without holding, as marketing for SONGCHAINN.
export const LICENCE_MIN_TOKENS = 10_000;
const LICENCE =
  "Streaming SONGCHAINN music outside songchainn.com requires holding at least 10,000 tokens of that song's coin. Credit the artist and link back to the song on songchainn.com.";

// A listen is 30 seconds heard, the same bar as the app (PLAY_THRESHOLD_SECONDS).
const PLAY_SECONDS = 30;
const PLAY_REPORT = {
  url: "https://www.songchainn.com/feed/play",
  method: "POST",
  after_seconds_heard: PLAY_SECONDS,
  body: { song: "the song's id", player: "your player's name" },
  rule: "Every play of a SONGCHAINN song counts as a stream wherever it happens. Report each one once. A song played to a room or a stream is one play. The embed player already reports its own.",
};
// Players artists see by name on their activity board. Anything else shows as "other player".
const PLAYERS = new Set(["sparkz", "dj zao", "mixz local", "lwimbo", "embed"]);

const slugOf = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// "IMan Afrikah ft Santana" lives under iman-afrikah, as the app and share cards do.
const leadArtist = (a: string) => a.split(/\s+(?:ft\.?|feat\.?|x|&)\s+/i)[0];
const RENAMED: Record<string, string> = { "7roo7h-based": "7roo7h", nda: "n6a" };

function esc(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type Row = {
  id: string;
  title: string | null;
  artist_name: string | null;
  artist_id: string | null;
  audio_url: string | null;
  cover_art_url: string | null;
  created_at: string;
};

export type FeedSong = {
  id: string;
  title: string;
  artist: string;
  artist_slug: string;
  song_slug: string;
  audio_url: string;
  artwork: string | null;
  page_url: string;
  embed_url: string;
  coin: string | null;
  plays: number;
  /** People who liked it here or backed it on Sparkz, each counted once. */
  supporters: number;
  /** All-time pulses: listeners marking the moment a song hit them. */
  pulses: number;
};

export type FeedArtist = {
  id: string;
  name: string;
  slug: string;
  image: string | null;
  cover: string | null;
  bio: string | null;
  verified: boolean;
  songs: number;
  plays: number;
  supporters: number;
  page_url: string;
  /** Their Hearth on Sparkz, when they have one. */
  hearth_slug: string | null;
};

/** Who the home page's charts show, the same rule as src/lib/placement.ts: a founding song (no
 *  audition tier) always, an uploaded one when its artist is verified, whatever its tier. */
export function onFrontChart(song: { tier: string | null; artist_id: string | null } | undefined, verified: Set<string>): boolean {
  if (!song?.tier || !["master", "release", "raw"].includes(song.tier)) return true;
  return !!song.artist_id && verified.has(song.artist_id);
}

/** Today's top 10, and what just happened. Never who did it. */
async function loadSignal() {
  const [feed, artists, top, raw, auditioned, verifiedRows] = await Promise.all([
    loadFeed(),
    loadArtists(),
    rest<{ song_id: string; plays_week: number }>("rpc/daily_top_songs?p_limit=50"),
    rest<unknown>("rpc/public_signal") as Promise<unknown>,
    rest<{ id: string; artist_id: string | null; tier: string | null }>("songs?select=id,artist_id,tier:audition->>tier&is_published=eq.true&audition=not.is.null&limit=2000"),
    rest<{ artist_id: string }>("artist_accounts?select=artist_id&is_verified=eq.true"),
  ]);
  if (!feed || !artists || !top || !raw || !auditioned || !verifiedRows) return null;
  const tiers = new Map(auditioned.map((s) => [s.id, s]));
  const verified = new Set(verifiedRows.map((r) => String(r.artist_id)));
  const signal = raw as {
    plays_week: number; plays_total: number; pulses_week?: number; pulses_total?: number;
    song_pulses?: Record<string, number>; live_battle: { a: string; b: string } | null;
    moments: { kind: string; song_id: string | null; artist_id: string | null; at: string; note: string | null }[];
  };
  const songs = new Map(feed.map((s) => [s.id, s]));
  const byId = new Map(artists.map((a) => [a.id, a]));
  const bySlug = new Map(artists.map((a) => [a.slug, a]));
  const top10 = top.flatMap((t) => {
    const song = onFrontChart(tiers.get(t.song_id), verified) ? songs.get(t.song_id) : undefined;
    return song ? [{ ...song, plays_week: t.plays_week, pulses_week: signal.song_pulses?.[t.song_id] ?? 0, hearth_slug: bySlug.get(song.artist_slug)?.hearth_slug ?? null }] : [];
  }).slice(0, 10).map((s, i) => ({ rank: i + 1, ...s }));
  const moments = signal.moments.flatMap((m) => {
    const song = m.song_id ? songs.get(m.song_id) : undefined;
    const artist = song ? bySlug.get(song.artist_slug) : m.artist_id ? byId.get(m.artist_id) : undefined;
    if (m.kind === "battle") return m.note ? [{ kind: m.kind, at: m.at, text: m.note, url: `${SITE}/wavewarz-africa`, artist_slug: null, hearth_slug: null }] : [];
    const name = song?.title ?? artist?.name;
    if (!name) return [];
    const from = m.note === "sparkz" ? " on Sparkz" : "";
    const text = m.kind === "pulse" ? `${name} was pulsed${m.note ? ` at ${m.note}` : ""}`
      : m.kind === "release" ? `${song?.artist ?? ""} released ${name}` : `New support for ${name}${from}`;
    return [{ kind: m.kind, at: m.at, text, url: song?.page_url ?? artist?.page_url ?? SITE, artist_slug: artist?.slug ?? song?.artist_slug ?? null, hearth_slug: artist?.hearth_slug ?? null }];
  });
  return {
    source: "SONGCHAINN",
    site: SITE,
    updated_at: new Date().toISOString(),
    // Today and the seven days before it, in Lusaka time. Every play counts as it happens.
    top10_note: "Most played in the last 7 days and today, counting live. Same songs as the Weekly Chart on the home page.",
    top10,
    moments,
    plays_week: signal.plays_week,
    plays_total: signal.plays_total,
    // A pulse is a listener holding a song at the moment it hits; it lights up every open SONGCHAINN screen.
    pulses_week: signal.pulses_week ?? 0,
    pulses_total: signal.pulses_total ?? 0,
    pulse_note: "A pulse is a listener marking the exact moment a song hits them. It sends a wave across every SONGCHAINN screen open at that second.",
    songs: feed.length,
    artists: artists.length,
    live_battle: signal.live_battle,
  };
}

async function loadArtists(): Promise<FeedArtist[] | null> {
  const rows = await rest<{
    artist_id: string; name: string | null; image: string | null; cover: string | null; bio: string | null;
    verified: boolean; hearth_slug: string | null; songs: number; plays: number; supporters: number;
  }>("rpc/public_artist_profiles");
  if (!rows) return null;
  return rows.filter((r) => r.name && slugOf(r.name)).map((r) => ({
    id: r.artist_id,
    name: r.name as string,
    slug: slugOf(r.name as string),
    image: r.image,
    cover: r.cover,
    bio: r.bio || FOUNDING_BIOS[r.artist_id] || null,
    verified: r.verified,
    songs: r.songs,
    plays: r.plays,
    supporters: r.supporters,
    page_url: `${SITE}/${slugOf(r.name as string)}`,
    hearth_slug: r.hearth_slug,
  }));
}

async function rest<T>(query: string): Promise<T[] | null> {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const r = await fetch(`${url}/rest/v1/${query}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    return (await r.json()) as T[];
  } catch {
    return null;
  }
}

// Published songs with a playable https file, oldest first so a repeated title keeps its
// plain slug on the first one and later ones get -2, -3. Paused artists are left out.
export function toFeed(rows: Row[], paused: Set<string>, coins: Map<string, string>, counts: Map<string, { plays: number; supporters: number }> = new Map(), pulses: Map<string, number> = new Map()): FeedSong[] {
  const taken = new Map<string, number>();
  const out: FeedSong[] = [];
  for (const r of [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (!r.title || !r.artist_name || !r.audio_url?.startsWith("https://")) continue;
    if (r.artist_id && paused.has(r.artist_id)) continue;
    const artistSlug = slugOf(leadArtist(r.artist_name));
    const base = slugOf(r.title);
    if (!artistSlug || !base) continue;
    const key = `${artistSlug}/${base}`;
    const n = (taken.get(key) ?? 0) + 1;
    taken.set(key, n);
    const songSlug = n === 1 ? base : `${base}-${n}`;
    out.push({
      id: r.id,
      title: r.title,
      artist: r.artist_name,
      artist_slug: artistSlug,
      song_slug: songSlug,
      audio_url: r.audio_url,
      artwork: r.cover_art_url?.startsWith("https://") ? r.cover_art_url : null,
      page_url: `${SITE}/${artistSlug}/${base}`,
      embed_url: `${SITE}/embed/${artistSlug}/${songSlug}`,
      coin: coins.get(r.id) ?? null,
      plays: counts.get(r.id)?.plays ?? 0,
      supporters: counts.get(r.id)?.supporters ?? 0,
      pulses: pulses.get(r.id) ?? 0,
    });
  }
  return out;
}

// The last counts really read, kept while this instance lives. A failed read used to go out as
// 0 streams for every song (seen on Sparkz, 30 Dec 2026).
type PlayCount = { song_id: string; play_count: number; like_count: number };
type PulseCount = { song_id: string; pulse_count: number };
let lastCounts: PlayCount[] | null = null;
let lastPulses: PulseCount[] | null = null;

/** Every published song. When the counts cannot be read it uses the last real ones, and with none
 *  it answers null, never zeros. The embed player shows no counts, so it does not need them. */
async function loadFeed(needCounts = true): Promise<FeedSong[] | null> {
  const [rows, paused, pageOnly, coins, newCounts, newPulses] = await Promise.all([
    rest<Row>("songs?select=id,title,artist_name,artist_id,audio_url,cover_art_url,created_at&is_published=eq.true&limit=2000"),
    rest<{ artist_id: string }>("paused_artists?select=artist_id"),
    // Page-only artists (IMan, 11 Dec 2026): their music stays on their own page.
    rest<{ artist_id: string }>("page_only_artists?select=artist_id"),
    rest<{ ref_id: string; token_address: string }>("chain_tokens?select=ref_id,token_address&kind=eq.song&status=eq.live"),
    rest<PlayCount>("rpc/get_song_popularity"),
    rest<PulseCount>("rpc/get_pulse_counts"),
  ]);
  if (newCounts?.length) lastCounts = newCounts;
  if (newPulses) lastPulses = newPulses;
  const counts = lastCounts;
  const pulses = lastPulses;
  if (!rows || (needCounts && (!counts || !pulses))) return null;
  return toFeed(
    rows,
    new Set([...(paused ?? []), ...(pageOnly ?? [])].map((p) => p.artist_id)),
    new Map((coins ?? []).map((c) => [c.ref_id, c.token_address])),
    new Map((counts ?? []).map((c) => [c.song_id, { plays: c.play_count, supporters: c.like_count }])),
    new Map((pulses ?? []).map((p) => [p.song_id, p.pulse_count])),
  );
}

// One listen outside the app, one row, the same row the app writes. The row's id is made from who,
// what and when, so a retry, a double tap or a reload inside the same 30 seconds lands on the same
// row and counts once. No listener account is attached, so it never pays points.
async function recordPlay(req: any): Promise<[number, object]> {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return [503, { ok: false, error: "Plays cannot be recorded right now. Try again shortly." }];

  // Browsers send this as text/plain, which needs no preflight.
  let body: any;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  } catch {
    body = null;
  }
  const song = String(body?.song ?? "").replace(/^songchainn:/, "");
  if (!/^[\w.:-]{1,100}$/.test(song)) return [400, { ok: false, error: "Send the song's id as \"song\"." }];
  const found = await rest<{ id: string }>(`songs?select=id&is_published=eq.true&id=eq.${encodeURIComponent(song)}`);
  if (!found) return [503, { ok: false, error: "The catalogue could not be read. Try again shortly." }];
  if (!found.length) return [404, { ok: false, error: "No song with that id on SONGCHAINN." }];

  // A player that was offline sends the time it was heard, up to a week back.
  const now = Date.now();
  const said = Number(body.at);
  const at = said > now - 7 * 86_400_000 && said < now ? said : now;
  const said_player = String(body.player ?? "").trim().toLowerCase();
  const who = `${req.headers["x-forwarded-for"] ?? ""}|${req.headers["user-agent"] ?? ""}`;
  const h = createHash("sha256").update(`${who}|${song}|${Math.floor(at / (PLAY_SECONDS * 1000))}`).digest("hex");
  const place = (name: string) => {
    const v = req.headers[name];
    if (typeof v !== "string" || !v) return null;
    try { return decodeURIComponent(v).slice(0, 80); } catch { return v.slice(0, 80); }
  };
  try {
    const r = await fetch(`${url}/rest/v1/song_analytics`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        id: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`,
        event_type: "play",
        song_id: song,
        source: PLAYERS.has(said_player) ? said_player : "other player",
        city: place("x-vercel-ip-city"),
        country: place("x-vercel-ip-country"),
        created_at: new Date(at).toISOString(),
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (r.status === 409) return [200, { ok: true, counted: false }];
    if (!r.ok) return [503, { ok: false, error: "The play was not recorded. Try again shortly." }];
    return [200, { ok: true, counted: true }];
  } catch {
    return [503, { ok: false, error: "The play was not recorded. Try again shortly." }];
  }
}

// Runs inside the embed page. Adds up seconds really heard, so skipping ahead does not count.
const EMBED_COUNTER = `(function(){
var a=document.querySelector("audio"),heard=0,at=0,wall=0,done=false,from="embed";
try{if(/(^|\\.)trysparkz\\.com$/.test(new URL(document.referrer).hostname))from="sparkz"}catch(e){}
function send(n,when){fetch("/feed/play",{method:"POST",keepalive:true,body:JSON.stringify({song:a.dataset.song,player:from,at:when})})
.then(function(r){if(r.status>=500)throw 0}).catch(function(){if(n<5)setTimeout(function(){send(n+1,when)},5000*n)})}
a.addEventListener("timeupdate",function(){var t=a.currentTime,w=Date.now(),d=t-at;
if(d>0&&d<=(w-wall)/1000*a.playbackRate+0.5)heard+=d;at=t;wall=w;
if(!done&&heard>=${PLAY_SECONDS}){done=true;send(1,w)}});
a.addEventListener("play",function(){wall=Date.now();at=a.currentTime});
a.addEventListener("ended",function(){heard=0;done=false});
})()`;

function player(s: FeedSong, autoplay = false): string {
  const art = s.artwork || LOGO;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(s.title)} by ${esc(s.artist)} on SONGCHAINN</title>
<link rel="canonical" href="${esc(s.page_url)}">
<meta name="robots" content="noindex">
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0d0d0f;color:#f2f2f2;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.p{display:flex;gap:12px;align-items:center;padding:12px;height:100%;min-height:120px}
.a{width:96px;height:96px;flex:none;border-radius:10px;object-fit:cover;background:#222}
.m{min-width:0;flex:1;display:flex;flex-direction:column;gap:6px}
.t{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.r{font-size:13px;color:#a8a8ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
audio{width:100%;height:36px}
.l{font-size:12px;color:#a8a8ad;text-decoration:none}.l:hover{color:#f2f2f2}
</style></head>
<body><div class="p">
<img class="a" src="${esc(art)}" alt="">
<div class="m">
<div class="t">${esc(s.title)}</div>
<div class="r">${esc(s.artist)}</div>
<audio controls${autoplay ? " autoplay" : ""} preload="none" data-song="${esc(s.id)}" src="${esc(s.audio_url)}"></audio>
<a class="l" href="${esc(s.page_url)}" target="_blank" rel="noopener">Listen on SONGCHAINN</a>
</div></div><script>${EMBED_COUNTER}</script></body></html>`;
}

export default async function handler(req: any, res: any) {
  const mode = String(req.query?.mode || "feed");

  if (mode === "play") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    const [status, answer] = req.method === "POST" ? await recordPlay(req) : [req.method === "GET" ? 200 : 405, PLAY_REPORT];
    res.statusCode = status as number;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(answer));
    return;
  }

  const rawArtist = slugOf(String(req.query?.artist || ""));
  const artist = RENAMED[rawArtist] || rawArtist;
  const song = slugOf(String(req.query?.song || ""));

  // "artists" is a reserved address on the site, so no artist can be called it.
  if (mode === "feed" && artist === "artists") {
    const artists = await loadArtists();
    res.statusCode = artists ? 200 : 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (artists) res.setHeader("Cache-Control", "public, max-age=60, s-maxage=120, stale-while-revalidate=600");
    res.end(JSON.stringify(artists
      ? { source: "SONGCHAINN", site: SITE, count: artists.length, artists }
      : { ok: false, error: "The artists could not be read. Try again shortly." }));
    return;
  }

  if (mode === "feed" && artist === "signal") {
    const signal = await loadSignal();
    res.statusCode = signal ? 200 : 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (signal) res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
    res.end(JSON.stringify(signal ?? { ok: false, error: "The signal could not be read. Try again shortly." }));
    return;
  }

  const [feed, artists] = await Promise.all([loadFeed(mode !== "embed"), artist && mode === "feed" ? loadArtists() : null]);
  if (!feed) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "The catalogue could not be read. Try again shortly." }));
    return;
  }

  if (mode === "embed") {
    // Players shared before "&" meant a collab used the whole name; they keep working.
    const hit =
      feed.find((s) => s.artist_slug === artist && s.song_slug === song) ??
      feed.find((s) => slugOf(s.artist) === artist && s.song_slug === song);
    if (!hit) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Song not found on SONGCHAINN.");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    // Made to sit in other sites' iframes.
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600");
    res.end(player(hit, req.query?.autoplay === "1"));
    return;
  }

  const songs = artist ? feed.filter((s) => s.artist_slug === artist) : feed;
  if (artist && songs.length === 0) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "No artist with that name on SONGCHAINN." }));
    return;
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=120, stale-while-revalidate=600");
  res.end(
    JSON.stringify({
      source: "SONGCHAINN",
      site: SITE,
      licence: LICENCE,
      report_plays: PLAY_REPORT,
      count: songs.length,
      ...(artist ? { artist: artists?.find((a) => a.slug === artist) ?? null } : {}),
      songs,
    }),
  );
}

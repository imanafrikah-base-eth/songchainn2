// SONGCHAINN's public song feed and single-song embed player, one function (Vercel's
// function cap). Built 10 Dec 2026 so Sparkz (the SONGCHAINN Hearth) and other systems can
// play SONGCHAINN music, with every play pointing back at songchainn.xyz.
//
//   /feed.json                       every published song           (JSON)
//   /feed/<artist-slug>.json         one artist: their profile and songs (JSON)
//   /feed/artists.json               every artist's profile         (JSON)
//   /feed/signal.json                what is going on right now: today's top 10 and the latest moments (JSON)
//   /embed/<artist-slug>/<song-slug> a one-song player page, safe to put in an iframe
//                                    (?autoplay=1 starts the song; the iframe needs allow="autoplay")
//
// Licence (IMan, 10 Dec): anyone streaming SONGCHAINN music in their own system must hold
// at least LICENCE_MIN_TOKENS of that song's coin. The feed states the rule; the player does
// not check wallets yet, because song coins are not live yet and a wallet proof is needed.

import { FOUNDING_BIOS } from "./_founding-bios.js";

const SITE = "https://songchainn.xyz";
const LOGO = `${SITE}/songchainn-logo.webp`;
// IMan, 10 Dec: 10,000 tokens of the song's coin (about 4 US cents at launch price).
// IMan and Zaal stream without holding, as marketing for SONGCHAINN.
export const LICENCE_MIN_TOKENS = 10_000;
const LICENCE =
  "Streaming SONGCHAINN music outside songchainn.xyz requires holding at least 10,000 tokens of that song's coin. Credit the artist and link back to the song on songchainn.xyz.";

const slugOf = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// "IMan Afrikah ft Santana" lives under iman-afrikah, as the app and share cards do.
const leadArtist = (a: string) => a.split(/\s+(?:ft\.?|feat\.?|x|&)\s+/i)[0];
const RENAMED: Record<string, string> = { "7roo7h-based": "7roo7h" };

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

/** Today's top 10, and what just happened. Never who did it. */
async function loadSignal() {
  const [feed, artists, top, raw] = await Promise.all([
    loadFeed(),
    loadArtists(),
    rest<{ song_id: string; plays_week: number }>("rpc/daily_top_songs?p_limit=30"),
    rest<unknown>("rpc/public_signal") as Promise<unknown>,
  ]);
  if (!feed || !artists || !top || !raw) return null;
  const signal = raw as {
    plays_week: number; plays_total: number; live_battle: { a: string; b: string } | null;
    moments: { kind: string; song_id: string | null; artist_id: string | null; at: string; note: string | null }[];
  };
  const songs = new Map(feed.map((s) => [s.id, s]));
  const byId = new Map(artists.map((a) => [a.id, a]));
  const bySlug = new Map(artists.map((a) => [a.slug, a]));
  const top10 = top.flatMap((t) => {
    const song = songs.get(t.song_id);
    return song ? [{ ...song, plays_week: t.plays_week, hearth_slug: bySlug.get(song.artist_slug)?.hearth_slug ?? null }] : [];
  }).slice(0, 10).map((s, i) => ({ rank: i + 1, ...s }));
  const moments = signal.moments.flatMap((m) => {
    const song = m.song_id ? songs.get(m.song_id) : undefined;
    const artist = song ? bySlug.get(song.artist_slug) : m.artist_id ? byId.get(m.artist_id) : undefined;
    if (m.kind === "battle") return m.note ? [{ kind: m.kind, at: m.at, text: m.note, url: `${SITE}/wavewarz-africa`, artist_slug: null, hearth_slug: null }] : [];
    const name = song?.title ?? artist?.name;
    if (!name) return [];
    const from = m.note === "sparkz" ? " on Sparkz" : "";
    const text = m.kind === "release" ? `${song?.artist ?? ""} released ${name}` : `New support for ${name}${from}`;
    return [{ kind: m.kind, at: m.at, text, url: song?.song_url ?? artist?.page_url ?? SITE, artist_slug: artist?.slug ?? song?.artist_slug ?? null, hearth_slug: artist?.hearth_slug ?? null }];
  });
  return {
    source: "SONGCHAINN",
    site: SITE,
    updated_at: new Date().toISOString(),
    // The seven days that ended at the last midnight in Lusaka, so the list holds still all day.
    top10_note: "Most played in the last 7 days. A new list every midnight.",
    top10,
    moments,
    plays_week: signal.plays_week,
    plays_total: signal.plays_total,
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
export function toFeed(rows: Row[], paused: Set<string>, coins: Map<string, string>, counts: Map<string, { plays: number; supporters: number }> = new Map()): FeedSong[] {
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
    });
  }
  return out;
}

async function loadFeed(): Promise<FeedSong[] | null> {
  const [rows, paused, pageOnly, coins, counts] = await Promise.all([
    rest<Row>("songs?select=id,title,artist_name,artist_id,audio_url,cover_art_url,created_at&is_published=eq.true&limit=2000"),
    rest<{ artist_id: string }>("paused_artists?select=artist_id"),
    // Page-only artists (IMan, 11 Dec 2026): their music stays on their own page.
    rest<{ artist_id: string }>("page_only_artists?select=artist_id"),
    rest<{ ref_id: string; token_address: string }>("chain_tokens?select=ref_id,token_address&kind=eq.song&status=eq.live"),
    rest<{ song_id: string; play_count: number; like_count: number }>("rpc/get_song_popularity"),
  ]);
  if (!rows) return null;
  return toFeed(
    rows,
    new Set([...(paused ?? []), ...(pageOnly ?? [])].map((p) => p.artist_id)),
    new Map((coins ?? []).map((c) => [c.ref_id, c.token_address])),
    new Map((counts ?? []).map((c) => [c.song_id, { plays: c.play_count, supporters: c.like_count }])),
  );
}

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
<audio controls${autoplay ? " autoplay" : ""} preload="none" src="${esc(s.audio_url)}"></audio>
<a class="l" href="${esc(s.page_url)}" target="_blank" rel="noopener">Listen on SONGCHAINN</a>
</div></div></body></html>`;
}

export default async function handler(req: any, res: any) {
  const mode = String(req.query?.mode || "feed");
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

  const [feed, artists] = await Promise.all([loadFeed(), artist && mode === "feed" ? loadArtists() : null]);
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
      count: songs.length,
      ...(artist ? { artist: artists?.find((a) => a.slug === artist) ?? null } : {}),
      songs,
    }),
  );
}

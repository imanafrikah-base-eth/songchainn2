// SONGCHAINN's public song feed and single-song embed player, one function (Vercel's
// function cap). Built 10 Dec 2026 so Sparkz (the SONGCHAINN Hearth) and other systems can
// play SONGCHAINN music, with every play pointing back at songchainn.xyz.
//
//   /feed.json                       every published song           (JSON)
//   /feed/<artist-slug>.json         one artist's published songs   (JSON)
//   /embed/<artist-slug>/<song-slug> a one-song player page, safe to put in an iframe
//
// Licence (IMan, 10 Dec): anyone streaming SONGCHAINN music in their own system must hold
// at least LICENCE_MIN_TOKENS of that song's coin. The feed states the rule; the player does
// not check wallets yet, because song coins are not live yet and a wallet proof is needed.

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
const leadArtist = (a: string) => a.split(/\s+(?:ft\.?|feat\.?|x)\s+/i)[0];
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
};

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
export function toFeed(rows: Row[], paused: Set<string>, coins: Map<string, string>): FeedSong[] {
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
    });
  }
  return out;
}

async function loadFeed(): Promise<FeedSong[] | null> {
  const [rows, paused, pageOnly, coins] = await Promise.all([
    rest<Row>("songs?select=id,title,artist_name,artist_id,audio_url,cover_art_url,created_at&is_published=eq.true&limit=2000"),
    rest<{ artist_id: string }>("paused_artists?select=artist_id"),
    // Page-only artists (IMan, 11 Dec 2026): their music stays on their own page.
    rest<{ artist_id: string }>("page_only_artists?select=artist_id"),
    rest<{ ref_id: string; token_address: string }>("chain_tokens?select=ref_id,token_address&kind=eq.song&status=eq.live"),
  ]);
  if (!rows) return null;
  return toFeed(
    rows,
    new Set([...(paused ?? []), ...(pageOnly ?? [])].map((p) => p.artist_id)),
    new Map((coins ?? []).map((c) => [c.ref_id, c.token_address])),
  );
}

function player(s: FeedSong): string {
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
<audio controls preload="none" src="${esc(s.audio_url)}"></audio>
<a class="l" href="${esc(s.page_url)}" target="_blank" rel="noopener">Listen on SONGCHAINN</a>
</div></div></body></html>`;
}

export default async function handler(req: any, res: any) {
  const mode = String(req.query?.mode || "feed");
  const rawArtist = slugOf(String(req.query?.artist || ""));
  const artist = RENAMED[rawArtist] || rawArtist;
  const song = slugOf(String(req.query?.song || ""));

  const feed = await loadFeed();
  if (!feed) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: false, error: "The catalogue could not be read. Try again shortly." }));
    return;
  }

  if (mode === "embed") {
    const hit = feed.find((s) => s.artist_slug === artist && s.song_slug === song);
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
    res.end(player(hit));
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
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600");
  res.end(
    JSON.stringify({
      source: "SONGCHAINN",
      site: SITE,
      licence: LICENCE,
      count: songs.length,
      songs,
    }),
  );
}

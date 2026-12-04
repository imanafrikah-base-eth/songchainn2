// Mirrors SONGCHAINN onto Sparkz (trysparkz.com).
//
//   - A verified artist gets their own creator Hearth, owned by their wallet (no
//     Farcaster), and a Spark on the SONGCHAINN Hearth: "<artist> joined SONGCHAINN".
//   - Each song they release becomes a Spark on their own Hearth.
//   - ZAO Music artists (zao_music_artists) go under the ZAO Music parent Hearth.
//
// SONGCHAINN is the source of truth: what to send comes from sparkz_pending_artists and
// sparkz_pending_songs (migrations 20261203000100, 20261204000100), every link points back
// at songchainn.xyz, and Sparkz's partner routes are idempotent, so a retry never makes a
// second Hearth or Spark. The partner token (SPARKZ_SONGCHAINN_TOKEN) is scoped on the
// Sparkz side to SONGCHAINN Hearths only and is never admin there.
//
// Woken every 10 minutes by pg_cron. It needs no caller identity: it only mirrors what
// the database already says, runs at most once a minute (sparkz_claim_run), and does
// nothing at all until SPARKZ_SONGCHAINN_TOKEN is set. Deploy with verify_jwt off.
//
//   POST {}  ->  { ok, skipped?, artists: {sent, failed, collectiveRefused}, songs: {sent, failed} }

import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const SITE = "https://songchainn.xyz";
const SPARKZ = (Deno.env.get("SPARKZ_URL") || "https://trysparkz.com").replace(/\/+$/, "");
const SONGCHAINN_HEARTH = Deno.env.get("SPARKZ_SONGCHAINN_HEARTH_SLUG") || "songchainn";

// The same rule as toSlug in src/lib/slugRoutes.ts, so links land on the artist's and
// the song's named pages (songchainn.xyz/<artist>/<song>), never on an id.
export function toSlug(str: string): string {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Sparkz caps a Spark title at 120 characters.
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

// Sparkz is not ready for us yet: it does not accept the token (set here before Zaal set it
// in Vercel), or the SONGCHAINN Hearth is not open. That is no artist's fault, so the run
// stops without recording a failure: five recorded failures park an artist for good.
class NotReady extends Error {}

async function sparkz(path: string, token: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${SPARKZ}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sparkz-partner-token": token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401) throw new NotReady("Sparkz does not accept the token yet");
  if (!res.ok || !(out as { ok?: boolean }).ok) {
    const why = (out as { error?: unknown }).error;
    throw new Error(`${path} ${res.status}${why ? `: ${typeof why === "string" ? why : JSON.stringify(why)}` : ""}`);
  }
  return ((out as { data?: unknown }).data ?? {}) as Record<string, unknown>;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  // Trimmed: a secret pasted into the dashboard can carry a stray space or newline, and
  // Sparkz compares the header byte for byte.
  const token = (Deno.env.get("SPARKZ_SONGCHAINN_TOKEN") ?? "").trim();
  if (token.length < 32) return json({ ok: true, skipped: "not configured" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: claimed, error: claimError } = await db.rpc("sparkz_claim_run", { p_min_gap: "60 seconds" });
  if (claimError) return json({ ok: false, error: claimError.message }, 500);
  if (!claimed) return json({ ok: true, skipped: "ran less than a minute ago" });

  const record = async (kind: "artist" | "song", id: string, slug: string | null, sparkId: string | null, error: string | null) => {
    const { error: e } = await db.rpc("sparkz_record", {
      p_kind: kind, p_id: id, p_hearth_slug: slug, p_spark_id: sparkId, p_error: error,
    });
    if (e) console.error("[sparkz-sync] record failed", kind, id, e.message);
  };

  const result = { artists: { sent: 0, failed: 0, collectiveRefused: 0 }, songs: { sent: 0, failed: 0 } };

  // Artists: a handful per run, so a backlog trickles onto Sparkz instead of flooding
  // the SONGCHAINN Hearth and the approval queue at once. ZAO Music artists come first.
  const { data: artists, error: artistError } = await db.rpc("sparkz_pending_artists", { p_limit: 5 });
  if (artistError) return json({ ok: false, error: artistError.message }, 500);
  for (const a of (artists ?? []) as {
    artist_id: string;
    name: string;
    image: string | null;
    wallet: string | null;
    collective: string | null;
  }[]) {
    try {
      const artistUrl = `${SITE}/${toSlug(a.name)}`;
      const base = {
        artist_id: a.artist_id,
        name: clip(a.name, 80),
        link: artistUrl,
        ...(a.image ? { image: a.image } : {}),
        ...(a.wallet ? { owner_wallet: a.wallet } : {}),
      };
      // ZAO Music artists (zao_music_artists) go under the ZAO Music parent Hearth. A Sparkz
      // without collective support (before #523) refuses the field with a 400: the Hearth is
      // still opened without it, and removing and re-adding the artist re-sends it later.
      let hearth: Record<string, unknown>;
      if (a.collective) {
        try {
          hearth = await sparkz("/api/partners/songchainn/hearths", token, { ...base, collective: a.collective });
        } catch (err) {
          if (!(err instanceof Error) || !/ 400(:|$)/.test(err.message)) throw err;
          hearth = await sparkz("/api/partners/songchainn/hearths", token, base);
          result.artists.collectiveRefused++;
        }
      } else {
        hearth = await sparkz("/api/partners/songchainn/hearths", token, base);
      }
      const slug = String(hearth.slug ?? "");
      if (!slug) throw new Error("Sparkz returned no Hearth slug");
      const joined = await sparkz("/api/partners/songchainn/sparks", token, {
        hearth_slug: SONGCHAINN_HEARTH,
        external_id: `artist:${a.artist_id}`,
        kind: "moment",
        title: clip(`${a.name} joined SONGCHAINN`, 120),
        link: artistUrl,
      }).catch((err: unknown) => {
        if (err instanceof Error && /No Hearth with that slug/.test(err.message)) {
          throw new NotReady(`the ${SONGCHAINN_HEARTH} Hearth is not open on Sparkz yet`);
        }
        throw err;
      });
      const spark = (joined.spark ?? {}) as { id?: string };
      await record("artist", a.artist_id, slug, spark.id ?? null, null);
      result.artists.sent++;
    } catch (err) {
      if (err instanceof NotReady) return json({ ok: true, skipped: err.message, ...result });
      result.artists.failed++;
      await record("artist", a.artist_id, null, null, err instanceof Error ? err.message : String(err));
    }
  }

  // Songs, on Hearths that are already mirrored.
  const { data: songs, error: songError } = await db.rpc("sparkz_pending_songs", { p_limit: 25 });
  if (songError) return json({ ok: false, error: songError.message, ...result }, 500);
  for (const s of (songs ?? []) as { song_id: string; title: string; artist_id: string; artist_name: string | null; hearth_slug: string }[]) {
    try {
      const artistSlug = toSlug(s.artist_name || s.hearth_slug);
      const out = await sparkz("/api/partners/songchainn/sparks", token, {
        hearth_slug: s.hearth_slug,
        external_id: `song:${s.song_id}`,
        kind: "moment",
        title: clip(s.title, 120),
        link: `${SITE}/${artistSlug}/${toSlug(s.title)}`,
      });
      const spark = (out.spark ?? {}) as { id?: string };
      await record("song", s.song_id, s.hearth_slug, spark.id ?? null, null);
      result.songs.sent++;
    } catch (err) {
      if (err instanceof NotReady) return json({ ok: true, skipped: err.message, ...result });
      result.songs.failed++;
      await record("song", s.song_id, s.hearth_slug, null, err instanceof Error ? err.message : String(err));
    }
  }

  return json({ ok: true, ...result });
});

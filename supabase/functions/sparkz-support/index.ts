// Support given on Sparkz, counted on SONGCHAINN.
//
// When somebody signed in to Sparkz backs a SONGCHAINN artist or song there, Sparkz's server
// tells us here, and record_sparkz_support stores it: once per person, and a wallet that
// already supports the same thing on SONGCHAINN is not counted twice.
//
// Server to server only. Sparkz proves itself with the partner token both sides already share
// (SPARKZ_SONGCHAINN_TOKEN, the one sparkz-sync sends). It can add support and nothing else.
// Deploy with verify_jwt off.
//
//   POST { kind: "artist" | "song", id, backer_key, wallet? }  ->  { ok, counted }

import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Compares every character, so the answer time says nothing about how much matched.
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  const token = (Deno.env.get("SPARKZ_SONGCHAINN_TOKEN") ?? "").trim();
  if (token.length < 32 || !same(req.headers.get("x-sparkz-partner-token") ?? "", token)) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = body?.kind;
  const id = body?.id;
  const backer = body?.backer_key;
  const wallet = body?.wallet ?? null;
  if (
    (kind !== "artist" && kind !== "song") ||
    typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
    typeof backer !== "string" || !/^[0-9a-f]{64}$/.test(backer) ||
    (wallet !== null && (typeof wallet !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(wallet)))
  ) {
    return json({ ok: false, error: "Bad request" }, 400);
  }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data, error } = await db.rpc("record_sparkz_support", {
    p_kind: kind, p_id: id, p_backer_key: backer, p_wallet: wallet,
  });
  if (error) {
    const missing = /^No such/.test(error.message);
    if (!missing) console.error("[sparkz-support]", error.message);
    return json({ ok: false, error: missing ? error.message : "Could not save it" }, missing ? 404 : 500);
  }
  return json({ ok: true, counted: data === true });
});

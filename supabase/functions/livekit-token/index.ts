const getEnv = (key: string): string | undefined => {
  const denoEnv = (globalThis as any)?.Deno?.env;
  if (denoEnv?.get) return denoEnv.get(key);
  const nodeEnv = (globalThis as any)?.process?.env;
  if (nodeEnv && typeof nodeEnv === "object") return nodeEnv[key];
  return undefined;
};

const ALLOWED_ORIGINS = new Set<string>(
  (getEnv("ALLOWED_ORIGINS") ??
    "https://songchainn.com,https://www.songchainn.com,https://songchainn.xyz,https://app.songchainn.xyz,https://www.songchainn.xyz,https://beta.songchainn.xyz,http://localhost:5173,http://127.0.0.1:5173")
    .split(",").map((s) => s.trim()).filter(Boolean),
);

function corsFor(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : "";
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

const json = (origin: string | null, body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { ...corsFor(origin), "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });

const base64UrlEncode = (input: Uint8Array | string): string => {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const signHs256 = async (data: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return base64UrlEncode(new Uint8Array(signature));
};

const buildJwt = async (payload: Record<string, unknown>, secret: string): Promise<string> => {
  const header = { alg: "HS256", typ: "JWT" };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = await signHs256(signingInput, secret);
  return `${signingInput}.${signature}`;
};

const getAuthenticatedUser = async (req: Request) => {
  const supabaseUrl = getEnv("SUPABASE_URL");
  const supabaseAnonKey = getEnv("SUPABASE_ANON_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!supabaseUrl || !supabaseAnonKey || !authHeader) return null;

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: authHeader,
    },
  });
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as { id?: string; email?: string } | null;
};

const serviceGet = async (path: string): Promise<Array<Record<string, unknown>> | null> => {
  const supabaseUrl = getEnv("SUPABASE_URL");
  const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return null;
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` },
    });
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
  } catch {
    return null;
  }
};

// Returns the explicit role for this user in this battle room, or null if no
// membership row exists. Throws on infrastructure errors so the caller can
// fail closed rather than silently downgrading to "audience" on a network
// blip — that previously let a transient outage hand out tokens to anyone.
const getBattleRole = async (
  battleId: string,
  userId: string,
): Promise<{ role: string | null; error?: "config" | "lookup" }> => {
  if (!getEnv("SUPABASE_URL") || !getEnv("SUPABASE_SERVICE_ROLE_KEY")) return { role: null, error: "config" };
  const rows = await serviceGet(
    `battle_rooms?select=role&battle_id=eq.${encodeURIComponent(battleId)}&user_id=eq.${encodeURIComponent(userId)}&order=last_seen_at.desc&limit=1`,
  );
  if (rows === null) return { role: null, error: "lookup" };
  return { role: (rows[0]?.role as string | undefined) ?? null };
};

const handler = async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { headers: corsFor(origin) });
  if (req.method !== "POST") return json(origin, { error: "Method not allowed" }, { status: 405 });

  try {
    const livekitApiKey = getEnv("LIVEKIT_API_KEY");
    const livekitApiSecret = getEnv("LIVEKIT_API_SECRET") || getEnv("LIVEKIT_SECRET");
    const livekitWsUrl = getEnv("LIVEKIT_WS_URL") || getEnv("LIVEKIT_URL");
    if (!livekitApiKey || !livekitApiSecret || !livekitWsUrl) {
      return json(origin, { error: "Missing LIVEKIT_API_KEY / LIVEKIT_API_SECRET / LIVEKIT_WS_URL" }, { status: 500 });
    }

    const user = await getAuthenticatedUser(req);
    if (!user?.id) return json(origin, { error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const roomName = String((body as any)?.roomName || "").trim();
    const participantName = String((body as any)?.participantName || "").trim() || "WWA Listener";
    if (!roomName) return json(origin, { error: "roomName is required" }, { status: 400 });

    // In-app voice is on per battle since 11 Sep 2026. A battle whose host has
    // not turned it on gets no room pass at all, whatever the caller's role.
    const battleRows = await serviceGet(`battles?select=voice_enabled&id=eq.${encodeURIComponent(roomName)}&limit=1`);
    if (battleRows === null) return json(origin, { error: "Could not check this battle" }, { status: 503 });
    if (battleRows[0]?.voice_enabled !== true) {
      return json(origin, { error: "In-app voice is not on for this battle" }, { status: 403 });
    }

    const lookup = await getBattleRole(roomName, user.id);
    if (lookup.error === "config") {
      return json(origin, { error: "Server misconfigured" }, { status: 500 });
    }
    if (lookup.error === "lookup") {
      // Fail closed — never hand out a room token if we couldn't verify membership.
      return json(origin, { error: "Could not verify room membership" }, { status: 503 });
    }
    if (lookup.role === null) {
      // No battle_rooms row → not a member. The client must insert one
      // (which it already does on room join) before requesting a token.
      return json(origin, { error: "Not a member of this room" }, { status: 403 });
    }
    const role = lookup.role;
    const canPublish = role === "host" || role === "co-host" || role === "speaker";
    const now = Math.floor(Date.now() / 1000);
    const exp = now + 60 * 60;

    const payload = {
      iss: livekitApiKey,
      sub: user.id,
      iat: now,
      nbf: now - 5,
      exp,
      jti: crypto.randomUUID(),
      name: participantName,
      metadata: JSON.stringify({ battle_id: roomName, role }),
      video: {
        room: roomName,
        roomJoin: true,
        canPublish,
        canSubscribe: true,
        canPublishData: true,
      },
    };

    const token = await buildJwt(payload, livekitApiSecret);
    return json(origin, {
      token,
      wsUrl: livekitWsUrl,
      roomName,
      identity: user.id,
      role,
    });
  } catch (error) {
    return json(origin, { error: String((error as any)?.message ?? error) }, { status: 500 });
  }
};

const denoServe = (globalThis as any)?.Deno?.serve;
if (typeof denoServe === "function") {
  denoServe(handler);
} else {
  (globalThis as any).addEventListener?.("fetch", (event: any) => {
    event.respondWith(handler(event.request));
  });
}

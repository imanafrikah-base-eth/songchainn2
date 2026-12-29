/**
 * The Room's next record, downloaded whole before it is due, so a network drop at the
 * change (or during the song) is never heard. A download cut off part way picks up from
 * where it stopped instead of starting over.
 */
interface Ahead {
  chunks: BlobPart[];
  bytes: number;
  objectUrl: string | null;
  busy: AbortController | null;
  tries: number;
  notBefore: number;
}

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TRIES = 12;
const tracks = new Map<string, Ahead>();

/** The downloaded copy when it is ready, otherwise the address itself. */
export const trackSrc = (url: string) => tracks.get(url)?.objectUrl ?? url;

/** Start (or carry on) downloading. Safe to call every second. */
export function downloadAhead(url: string) {
  let t = tracks.get(url);
  if (!t) {
    t = { chunks: [], bytes: 0, objectUrl: null, busy: null, tries: 0, notBefore: 0 };
    tracks.set(url, t);
  }
  if (t.objectUrl || t.busy || t.tries >= MAX_TRIES || Date.now() < t.notBefore) return;
  if (navigator.onLine === false) return;
  void download(url, t);
}

async function download(url: string, t: Ahead) {
  const control = new AbortController();
  t.busy = control;
  t.tries += 1;
  const had = t.bytes;
  // A connection that goes quiet is dropped and picked up again, not waited on forever.
  let quiet = 0;
  const heard = () => {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(() => control.abort(), 12_000);
  };
  try {
    heard();
    const res = await fetch(url, {
      signal: control.signal,
      headers: had > 0 ? { Range: `bytes=${had}-` } : undefined,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    if (had > 0 && res.status !== 206) {
      t.chunks = [];
      t.bytes = 0;
    }
    const expected = t.bytes + Number(res.headers.get('content-length') || 0);
    if (expected > MAX_BYTES) {
      t.tries = MAX_TRIES;
      control.abort();
      return;
    }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      heard();
      t.chunks.push(value as BlobPart);
      t.bytes += value.byteLength;
    }
    if (expected && t.bytes < expected) throw new Error('cut short');
    if (tracks.get(url) !== t) return;
    t.objectUrl = URL.createObjectURL(new Blob(t.chunks, { type: res.headers.get('content-type') || 'audio/mpeg' }));
    t.chunks = [];
  } catch {
    if (t.bytes > had) t.tries = 0; // It is getting there.
    else if (had > 0 && t.tries >= 3) {
      // Picking up part way is not working here: start clean.
      t.chunks = [];
      t.bytes = 0;
    }
    t.notBefore = Date.now() + 2000;
  } finally {
    window.clearTimeout(quiet);
    t.busy = null;
  }
}

/** Let go of every download except these addresses and whatever a player is still holding. */
export function keepOnlyAhead(urls: string[], heldSrcs: string[]) {
  for (const [url, t] of tracks) {
    if (urls.includes(url) || (t.objectUrl && heldSrcs.includes(t.objectUrl))) continue;
    tracks.delete(url);
    t.busy?.abort();
    if (t.objectUrl) URL.revokeObjectURL(t.objectUrl);
  }
}

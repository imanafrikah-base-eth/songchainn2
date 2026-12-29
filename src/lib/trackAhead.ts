/**
 * The record playing and the one after it, downloaded whole while the line is good, so a
 * network drop during a song or at the change is never heard, in the Room and out of it. A download cut off part way picks up from
 * where it stopped instead of starting over.
 */
interface Ahead {
  chunks: BlobPart[];
  bytes: number;
  objectUrl: string | null;
  busy: AbortController | null;
  tries: number;
  notBefore: number;
  /** The whole file's size, once the server has said. */
  size: number;
}

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TRIES = 12;
const tracks = new Map<string, Ahead>();

/** The downloaded copy when it is ready, otherwise the address itself. */
export const trackSrc = (url: string) => tracks.get(url)?.objectUrl ?? url;

/** Is the whole song on this device already? */
export const hasCopy = (url: string) => !!tracks.get(url)?.objectUrl;

type Line = { saveData?: boolean; type?: string };
const line = () => (navigator as Navigator & { connection?: Line }).connection;
export const savingData = () => !!line()?.saveData;

/** How big a song may be to be fetched a second time while it plays. A big WAV on mobile data
 *  is not: that is somebody's money. The next song has no such limit, it is only fetched once. */
export const copyLimit = () => (savingData() ? 0 : line()?.type === 'cellular' ? 12 * 1024 * 1024 : MAX_BYTES);

/** Start (or carry on) downloading. Safe to call every second. */
export function downloadAhead(url: string, limit = MAX_BYTES) {
  if (limit <= 0 || !/^https?:/.test(url)) return;
  let t = tracks.get(url);
  if (!t) {
    t = { chunks: [], bytes: 0, objectUrl: null, busy: null, tries: 0, notBefore: 0, size: 0 };
    tracks.set(url, t);
  }
  if (t.size > limit) return;
  if (t.objectUrl || t.busy || t.tries >= MAX_TRIES || Date.now() < t.notBefore) return;
  if (navigator.onLine === false) return;
  void download(url, t, limit);
}

/** A song saved for offline is in the browser's cache, but an audio element asks for pieces of a
 *  file and never gets that copy (public/sw.js). Take it out and hand it over whole. */
export async function takeSavedCopy(url: string) {
  if (hasCopy(url) || !('caches' in window)) return;
  try {
    const saved = await (await caches.match(url))?.blob();
    if (!saved || saved.size < 1000 || hasCopy(url)) return;
    tracks.get(url)?.busy?.abort();
    tracks.set(url, { chunks: [], bytes: 0, objectUrl: URL.createObjectURL(saved), busy: null, tries: 0, notBefore: 0, size: saved.size });
  } catch {
    /* no cache here */
  }
}

async function download(url: string, t: Ahead, limit: number) {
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
      priority: 'low', // The song being heard goes first.
      headers: had > 0 ? { Range: `bytes=${had}-` } : undefined,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    if (had > 0 && res.status !== 206) {
      t.chunks = [];
      t.bytes = 0;
    }
    const expected = t.bytes + Number(res.headers.get('content-length') || 0);
    t.size = expected;
    if (expected > limit) {
      t.tries = 0;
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

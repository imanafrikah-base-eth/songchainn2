import type { Song } from '@/data/musicData';

/**
 * DJ $huffle's ear, ported from DJ Afrikah (the ZAO MixZ terminal brain, afrikah.mjs):
 * Camelot key, tempo and energy decide what mixes well out of what is playing, songs on the
 * same riddim get juggled back to back, and every change is a planned move, never the same
 * move twice running. The Room runs the same rules on the server (room_extend).
 *
 * One rule sits above the ear: never the same artist back to back, unless the person picked
 * a single artist to hear.
 */

export interface DjTraits {
  bpm: number | null;
  key: string | null;
  riddim: string | null;
}
export type DjTraitsMap = ReadonlyMap<string, DjTraits>;

export type DjMood = 'journey' | 'warmup' | 'peak' | 'party' | 'sunset' | 'morning';
export const DJ_MOODS: { id: DjMood; label: string; hint: string }[] = [
  { id: 'journey', label: 'Journey', hint: 'builds up, peaks, brings you home' },
  { id: 'warmup', label: 'Warm up', hint: 'starts easy and climbs' },
  { id: 'peak', label: 'Peak time', hint: 'high energy all the way' },
  { id: 'party', label: 'Party', hint: 'hardest hitters' },
  { id: 'sunset', label: 'Sunset', hint: 'starts warm, winds down' },
  { id: 'morning', label: 'Morning', hint: 'easy and light' },
];

export type MixMove = 'blend' | 'ride' | 'slam' | 'cut';
export interface MixPlan {
  move: MixMove;
  /** How long the two records overlap. */
  seconds: number;
  why: string;
}

const CAMELOT: Record<string, string> = {
  'G#m': '1A', Abm: '1A', B: '1B', 'D#m': '2A', Ebm: '2A', 'F#': '2B', Gb: '2B', 'A#m': '3A', Bbm: '3A', 'C#': '3B', Db: '3B',
  Fm: '4A', 'G#': '4B', Ab: '4B', Cm: '5A', 'D#': '5B', Eb: '5B', Gm: '6A', 'A#': '6B', Bb: '6B', Dm: '7A', F: '7B', Am: '8A', C: '8B',
  Em: '9A', G: '9B', Bm: '10A', D: '10B', 'F#m': '11A', Gbm: '11A', A: '11B', 'C#m': '12A', Dbm: '12A', E: '12B',
};

function camelot(k: string | null | undefined) {
  if (!k) return null;
  const s = String(k).trim().replace(/\s*minor$/i, 'm').replace(/\s*major$/i, '');
  const code = CAMELOT[s];
  return code ? { n: parseInt(code, 10), l: code.slice(-1), code } : null;
}

export function keyFit(a?: DjTraits, b?: DjTraits) {
  const x = camelot(a?.key);
  const y = camelot(b?.key);
  if (!x || !y) return { cost: 0.4, why: '' };
  const d = Math.min((x.n - y.n + 12) % 12, (y.n - x.n + 12) % 12);
  if (d === 0 && x.l === y.l) return { cost: 0, why: `same key ${x.code}` };
  if (d === 1 && x.l === y.l) return { cost: 0.05, why: `${x.code} to ${y.code}, next door on the wheel` };
  if (d === 0) return { cost: 0.1, why: `${x.code} to ${y.code}, major and minor of one key` };
  if (d === 2 && x.l === y.l) return { cost: 0.35, why: `${x.code} to ${y.code}, an energy lift` };
  return { cost: 1, why: `${x.code} to ${y.code}` };
}

export function tempoFit(a?: DjTraits, b?: DjTraits) {
  if (!a?.bpm || !b?.bpm) return { cost: 0.4, why: '' };
  const r = b.bpm / a.bpm;
  const pair = `${Math.round(a.bpm)} to ${Math.round(b.bpm)} BPM`;
  if ((r > 1.94 && r < 2.06) || (r > 0.485 && r < 0.515)) return { cost: 0.1, why: `${pair}, double time` };
  const pct = Math.abs(r - 1) * 100;
  if (pct <= 4) return { cost: 0, why: `${pair}, rides straight in` };
  if (pct <= 8) return { cost: 0.3, why: `${pair}, a tempo ride` };
  return { cost: 1, why: pair };
}

const energy = (t?: DjTraits) =>
  t?.bpm ? Math.max(0, Math.min(1, ((t.bpm < 95 ? t.bpm * 1.4 : t.bpm) - 80) / 70)) : 0.5;

function moodTarget(mood: DjMood, played: number, total: number) {
  const x = Math.min(1, played / Math.max(8, Math.min(total, 24)));
  switch (mood) {
    case 'warmup': return 0.25 + 0.4 * x;
    case 'peak': return 0.85;
    case 'party': return 0.88;
    case 'morning': return 0.38;
    case 'sunset': return 0.62 - 0.38 * x;
    default: return x < 0.72 ? 0.3 + 0.62 * (x / 0.72) : 0.92 - 0.45 * ((x - 0.72) / 0.28);
  }
}

/** A riddim named in a title ("TOPIER (ISLAND VILLA RIDDIM)") or held in the traits. */
function riddimOf(song: Song, t?: DjTraits) {
  if (t?.riddim) return t.riddim.toLowerCase();
  return (song.title.match(/([a-z0-9' ]+?)\s+riddim/i)?.[1] ?? '').trim().toLowerCase() || null;
}

/**
 * Who is on a record: the lead artist, any collaborator, and every name in the artist line,
 * so "IMan Afrikah x Rvssian" and "IMan Afrikah" count as the same artist coming back.
 */
export function artistKeys(song: Song): string[] {
  const keys = new Set<string>();
  if (song.artistId) keys.add(`id:${String(song.artistId).toLowerCase()}`);
  for (const id of song.collabArtistIds ?? []) keys.add(`id:${String(id).toLowerCase()}`);
  for (const part of String(song.artist ?? '').split(/\s*(?:&|,|\bx\b|\bft\.?|\bfeat\.?|\bfeaturing\b|\bvs\.?)\s*/i)) {
    const p = part.trim().toLowerCase();
    if (p) keys.add(`name:${p}`);
  }
  return [...keys];
}

export function sameArtist(a: Song | null | undefined, b: Song | null | undefined) {
  if (!a || !b) return false;
  const ka = new Set(artistKeys(a));
  return artistKeys(b).some((k) => ka.has(k));
}

const leadKey = (s: Song) => `id:${String(s.artistId ?? s.artist).toLowerCase()}`;
const sameRecording = (s: Song) => `${s.title.trim().toLowerCase()}|${leadKey(s)}`;

export interface SetEntry {
  song: Song;
  /** The move into this song from the one before; null for the opener. */
  mix: MixPlan | null;
}

/**
 * The whole set, in order. Every song plays once (re-uploads of one recording count once).
 * `oneArtist` lifts the artist rule: a set of one artist can only be that artist.
 */
export function buildDjSet(songs: Song[], traits: DjTraitsMap, opts: { mood: DjMood; oneArtist?: boolean }): SetEntry[] {
  const seen = new Set<string>();
  const pool: Song[] = [];
  for (const s of songs) {
    const k = sameRecording(s);
    if (seen.has(k) || seen.has(`id:${s.id}`)) continue;
    seen.add(k);
    seen.add(`id:${s.id}`);
    pool.push(s);
  }
  const total = pool.length;
  const tr = (s: Song) => traits.get(String(s.id));
  const out: SetEntry[] = [];
  let prev: Song | null = null;
  let lastMove: MixMove | null = null;

  while (pool.length) {
    // An artist holding more than half of what is left has to be spread out from now on,
    // or the end of the set is that artist back to back.
    const counts = new Map<string, number>();
    for (const s of pool) counts.set(leadKey(s), (counts.get(leadKey(s)) ?? 0) + 1);
    const dominant = [...counts.entries()].find(([, n]) => n * 2 > pool.length + 1)?.[0] ?? null;

    const target = moodTarget(opts.mood, out.length, total);
    const scored = pool.map((s, i) => {
      const t = tr(s);
      let rank = 0;
      if (!opts.oneArtist && prev && sameArtist(prev, s)) rank = 2;
      else if (!opts.oneArtist && dominant && leadKey(s) !== dominant) rank = 1;
      let cost = Math.abs(energy(t) - target) * 0.8;
      if (prev) {
        const pt = tr(prev);
        const pr = riddimOf(prev, pt);
        const sameRiddim = !!pr && pr === riddimOf(s, t);
        cost += keyFit(pt, t).cost + tempoFit(pt, t).cost - (sameRiddim ? 0.6 : 0);
      }
      // A little chance, so the same crate never plays the same set twice.
      cost += Math.random() * 0.45;
      return { i, s, rank, cost };
    });
    scored.sort((a, b) => a.rank - b.rank || a.cost - b.cost);
    const pick = scored[0];
    pool.splice(pick.i, 1);
    const mix = prev ? planMix(prev, pick.s, traits, lastMove) : null;
    if (mix) lastMove = mix.move;
    out.push({ song: pick.s, mix });
    prev = pick.s;
  }
  return out;
}

/** DJ Afrikah's choice of move for one change, never the one used last. */
export function planMix(from: Song, to: Song, traits: DjTraitsMap, lastMove: MixMove | null): MixPlan {
  const a = traits.get(String(from.id));
  const b = traits.get(String(to.id));
  const k = keyFit(a, b);
  const t = tempoFit(a, b);
  const ra = riddimOf(from, a);
  const sameRiddim = !!ra && ra === riddimOf(to, b);
  let choices: MixMove[];
  if (sameRiddim) choices = ['cut', 'blend'];
  else if (k.cost <= 0.35 && t.cost <= 0.3) choices = ['blend', 'ride', 'slam', 'blend'];
  else if (t.cost >= 1) choices = ['cut', 'slam'];
  else choices = ['slam', 'ride'];
  const fresh = choices.filter((c) => c !== lastMove);
  const list = fresh.length ? fresh : choices;
  const move = list[Math.floor(Math.random() * list.length)];
  const bar = 240 / (a?.bpm || 120);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const seconds =
    move === 'blend' ? clamp(16 * bar, 8, 20)
      : move === 'ride' ? clamp(8 * bar, 5, 12)
        : move === 'slam' ? clamp(4 * bar, 3, 8)
          : 0.5;
  const fit = sameRiddim
    ? `same riddim, ${ra.replace(/\b\w/g, (c) => c.toUpperCase())} Riddim`
    : [k.why, t.why].filter(Boolean).join('; ');
  return { move, seconds: Math.round(seconds * 100) / 100, why: [MOVE_LABEL[move], fit].filter(Boolean).join(': ') };
}

export const MOVE_LABEL: Record<MixMove, string> = {
  blend: 'blend',
  ride: 'ride it in under',
  slam: 'drop it out, slam it in',
  cut: 'cut on the one',
};

/**
 * Volume of the outgoing and incoming record at `p` (0 to 1) through a move. Volume only:
 * no Web Audio graph, so a record whose host sends no CORS header still plays.
 */
export function moveGains(move: MixMove | 'fade', p: number): { out: number; in: number } {
  const c = Math.max(0, Math.min(1, p));
  switch (move) {
    case 'blend': // equal power, both full in the middle of the mix
      return { out: Math.cos((c * Math.PI) / 2), in: Math.sin((c * Math.PI) / 2) };
    case 'ride': // the new one creeps in under, the old one holds, then leaves
      return { out: c < 0.6 ? 1 : Math.max(0, 1 - (c - 0.6) / 0.4), in: c < 0.8 ? 0.65 * (c / 0.8) : 0.65 + 0.35 * ((c - 0.8) / 0.2) };
    case 'slam': // the old one drops away, the new one lands at full on the one
      return { out: Math.max(0, 1 - c / 0.9) ** 2, in: c < 0.88 ? 0 : 1 };
    case 'cut':
      return { out: c < 0.5 ? 1 : 0, in: c < 0.5 ? 0 : 1 };
    default:
      return { out: 1 - c, in: c };
  }
}

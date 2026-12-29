import { supabase } from '@/integrations/supabase/client';

/**
 * Every play is written down on the device before it is sent, and crossed off
 * only when the server says it has it. A dropped line, a refused request or a
 * closed app used to throw the play away; now it goes again until it lands.
 *
 * Each play carries its own id, so sending one twice can never count it twice:
 * the server refuses the copy, and that refusal means it already has it.
 */
export interface PlayRow {
  id: string;
  event_type: 'play' | 'pulse';
  song_id: string;
  user_id: string | null;
  source: string | null;
  city?: string | null;
  country?: string | null;
  /** The shared play in the Room or a battle. See listenGroup.ts. */
  group_key?: string | null;
  /** Where in the song a pulse was thrown. */
  position_seconds?: number | null;
}

const OUTBOX_KEY = 'songchainn_play_outbox_v1';
const OLD_OFFLINE_KEY = 'songchainn_offline_plays_v1';
const MAX_WAITING = 2000;
const DUPLICATE = '23505';

// Storage can be refused (private browsing), so the list also lives in memory.
let memory: PlayRow[] = [];
/** landed: the server has it. refused: it answered no to this one. down: no answer at all. */
type Outcome = 'landed' | 'refused' | 'down';
const sending = new Map<string, Promise<Outcome>>();

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function read(): PlayRow[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]');
    const stored = Array.isArray(parsed) ? (parsed as PlayRow[]).filter((r) => r?.id && r?.song_id) : [];
    const known = new Set(stored.map((r) => r.id));
    return [...stored, ...memory.filter((r) => !known.has(r.id))];
  } catch {
    return memory;
  }
}

function write(rows: PlayRow[]) {
  const kept = rows.slice(-MAX_WAITING);
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(kept));
    memory = [];
  } catch {
    memory = kept;
  }
}

const landed = (error: { code?: string } | null) => !error || error.code === DUPLICATE;

async function deliver(row: PlayRow): Promise<Outcome> {
  try {
    let { error } = await supabase.from('song_analytics').insert(row as never);
    // A session that lapsed mid-song is refused for naming its user. The
    // listen still happened, so it is kept without the name. Only when the
    // server answered: a dropped line keeps the name and goes again whole.
    if (error?.code && !landed(error) && row.user_id) {
      ({ error } = await supabase.from('song_analytics').insert({ ...row, user_id: null } as never));
    }
    if (!landed(error)) return error?.code ? 'refused' : 'down';
    memory = memory.filter((r) => r.id !== row.id);
    write(read().filter((r) => r.id !== row.id));
    return 'landed';
  } catch {
    return 'down';
  }
}

function send(row: PlayRow): Promise<Outcome> {
  const already = sending.get(row.id);
  if (already) return already;
  const job = deliver(row).finally(() => sending.delete(row.id));
  sending.set(row.id, job);
  return job;
}

/** Keep a play and send it. True once the server has it; false means it is waiting to go again. */
export function recordPlay(play: Omit<PlayRow, 'id' | 'event_type' | 'position_seconds'>): Promise<boolean> {
  return keepAndSend({ ...play, id: newId(), event_type: 'play' });
}

/** The same promise for a pulse: kept until the server has counted it. */
export function recordPulse(pulse: Pick<PlayRow, 'song_id' | 'user_id' | 'position_seconds'>): Promise<boolean> {
  return keepAndSend({ ...pulse, id: newId(), event_type: 'pulse', source: null });
}

function keepAndSend(row: PlayRow): Promise<boolean> {
  write([...read(), row]);
  return send(row).then((outcome) => outcome === 'landed');
}

/** Send everything still waiting. Returns how many landed. */
export async function flushPlays(): Promise<number> {
  if (!navigator.onLine) return 0;
  let count = 0;
  for (const row of read()) {
    if (sending.has(row.id)) continue;
    const outcome = await send(row);
    // The line is down: leave the rest for the next try. A play refused on its
    // own never holds up the ones behind it.
    if (outcome === 'down') break;
    if (outcome === 'landed') count += 1;
  }
  return count;
}

/** Plays kept by the older offline list, moved over once so none are left behind. */
export function adoptOldOfflinePlays(userId: string | null, minSeconds: number) {
  try {
    const raw = localStorage.getItem(OLD_OFFLINE_KEY);
    if (!raw) return;
    const old = JSON.parse(raw) as Array<{ songId?: string; durationSeconds?: number }>;
    const rows = (Array.isArray(old) ? old : [])
      .filter((p) => typeof p.songId === 'string' && Number(p.durationSeconds) >= minSeconds)
      .map((p): PlayRow => ({ id: newId(), event_type: 'play', song_id: p.songId as string, user_id: userId, source: 'offline' }));
    if (rows.length) write([...read(), ...rows]);
    localStorage.removeItem(OLD_OFFLINE_KEY);
  } catch {
    void 0;
  }
}

import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

/**
 * The one line every pulse travels on.
 *
 * Every open SONGCHAINN screen listens here, signed in or not, and every pulse is
 * sent here (IMan, 27 Dec 2026: a pulse reaches everyone online, whatever screen
 * they are on). Never open `pulse-global` with supabase.channel() anywhere else:
 * the client hands back this same channel, so removing "yours" closes it for the
 * whole app. That is how closing the full player used to silence later pulses.
 */
export interface Pulse {
  songId: string;
  userId: string | null;
  positionSeconds: number | null;
  /** True when this screen sent it. */
  mine: boolean;
}

type Listener = (pulse: Pulse) => void;

const listeners = new Set<Listener>();
let line: RealtimeChannel | null = null;

function tell(pulse: Pulse) {
  listeners.forEach((hear) => {
    try {
      hear(pulse);
    } catch {
      /* one broken listener must not stop the others */
    }
  });
}

function openLine(): RealtimeChannel {
  if (line && line.state !== 'closed') return line;
  const channel = supabase.channel('pulse-global', { config: { broadcast: { self: false } } });
  channel.on('broadcast', { event: 'pulse' }, (msg) => {
    const p = (msg.payload ?? {}) as { songId?: unknown; userId?: unknown; positionSeconds?: unknown };
    if (typeof p.songId !== 'string' || !p.songId) return;
    tell({
      songId: p.songId,
      userId: typeof p.userId === 'string' ? p.userId : null,
      positionSeconds: typeof p.positionSeconds === 'number' && Number.isFinite(p.positionSeconds) ? p.positionSeconds : null,
      mine: false,
    });
  });
  channel.subscribe();
  line = channel;
  return channel;
}

/** Hear every pulse, your own included. Returns the way to stop. */
export function onPulse(hear: Listener): () => void {
  listeners.add(hear);
  openLine();
  return () => {
    listeners.delete(hear);
  };
}

/** Throw a pulse to everyone online. This screen shows it at once. */
export function throwPulse(pulse: Omit<Pulse, 'mine'>): void {
  tell({ ...pulse, mine: true });
  void openLine()
    .send({ type: 'broadcast', event: 'pulse', payload: pulse })
    .catch(() => undefined);
}

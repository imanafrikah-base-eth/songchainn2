import type { MixPlan } from '@/lib/djBrain';

/**
 * The mixes lined up for the player: "from song > to song" -> the move. DJ $huffle writes a whole
 * set here when it starts, the Room writes the move the server planned. The player reads it when
 * it changes records, and falls back to its short fade when nothing is planned.
 */
const plans = new Map<string, MixPlan>();
const key = (from: string, to: string) => `${from}>${to}`;

export function planMixes(entries: { from: string; to: string; plan: MixPlan }[], replace = false) {
  if (replace) plans.clear();
  for (const e of entries) plans.set(key(e.from, e.to), e.plan);
  // Never grows without end over a long session.
  if (plans.size > 2000) {
    const drop = plans.size - 2000;
    let i = 0;
    for (const k of plans.keys()) {
      if (i++ >= drop) break;
      plans.delete(k);
    }
  }
}

export function mixFor(from: string | null | undefined, to: string | null | undefined): MixPlan | null {
  if (!from || !to) return null;
  return plans.get(key(String(from), String(to))) ?? null;
}

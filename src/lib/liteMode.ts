/**
 * Light mode (IMan, 10 Dec 2026): SONGCHAINN for every device, the small and the old ones too.
 *
 * Light mode keeps every page, picture, colour and feature exactly as they are and turns off
 * only what burns the processor: moving backgrounds, looping animations, frosted-glass blur,
 * autoplaying video and the 3D worlds' extra resolution.
 *
 * It decides per device:
 *   - "auto" (the default): on when the device looks weak (few processor cores, little
 *     memory, data saver on) or the device already asks for less motion,
 *   - "on" / "off": the person's own choice from Settings, kept on this device only.
 *
 * Every part of the app that already respected "reduced motion" respects light mode too,
 * through prefersLessMotion() and usePrefersReducedMotion(). The CSS side is the `lite`
 * class on <html>, set before the first paint (initLiteMode in main.tsx).
 */

export type LitePreference = 'auto' | 'on' | 'off';

const KEY = 'sc-lite-mode';
const EVENT = 'sc-lite-change';

function readPreference(): LitePreference {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'on' || v === 'off' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** Why this device would get light mode on its own. Empty = it is strong enough. */
export function weakDeviceReasons(): string[] {
  if (typeof navigator === 'undefined') return [];
  const out: string[] = [];
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  // Only clearly weak devices: a good phone or computer keeps the full version. Chrome
  // reports memory rounded down (0.5, 1, 2, 4, 8 GB); Safari reports none.
  const cores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : null;
  const memory = typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null;
  if (cores !== null && cores <= 2) out.push(`${cores} processor cores`);
  if (memory !== null && memory <= 2) out.push(`${memory} GB of memory`);
  if (out.length === 0 && cores !== null && memory !== null && cores <= 4 && memory <= 4) {
    out.push(`${cores} processor cores and ${memory} GB of memory`);
  }
  if (nav.connection?.saveData) out.push('data saver is on');
  return out;
}

function systemReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function litePreference(): LitePreference {
  return typeof window === 'undefined' ? 'auto' : readPreference();
}

/** Is light mode on for this device right now? */
export function isLite(): boolean {
  if (typeof window === 'undefined') return false;
  const p = readPreference();
  if (p === 'on') return true;
  if (p === 'off') return false;
  return weakDeviceReasons().length > 0 || systemReducedMotion();
}

/**
 * The one check for "keep it still": light mode, or the device asking for less motion.
 * Use this wherever the app used to read prefers-reduced-motion directly.
 */
export function prefersLessMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return isLite() || systemReducedMotion();
}

function apply() {
  document.documentElement.classList.toggle('lite', isLite());
}

/** Saves the choice for this device and applies it at once, without a reload. */
export function setLitePreference(p: LitePreference) {
  try {
    if (p === 'auto') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, p);
  } catch {
    // Storage blocked (private browsing): it still applies for this visit.
  }
  apply();
  window.dispatchEvent(new Event(EVENT));
}

/** Call once before the first render, so the first paint is already light. */
export function initLiteMode() {
  if (typeof window === 'undefined') return;
  apply();
  try {
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
      apply();
      window.dispatchEvent(new Event(EVENT));
    });
  } catch {
    // Old browsers without matchMedia listeners: the choice still applies on the next load.
  }
}

/** Subscribe to light mode changes. Returns the unsubscribe function. */
export function onLiteChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

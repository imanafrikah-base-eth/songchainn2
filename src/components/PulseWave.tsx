import { memo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { isLite } from '@/lib/liteMode';
import { onPulse } from '@/lib/pulseWire';

/**
 * The pulse, on every screen.
 *
 * When anyone pulses a song, a wave crosses the screen of everyone who has
 * SONGCHAINN open, the edges glow twice like a heartbeat, and the cards and
 * buttons they are looking at swell and glow with it (IMan, 27 Dec 2026). Yours
 * starts where you tapped; somebody else's starts in the middle.
 *
 * It is drawn with element.animate, so light mode still shows it: it is one
 * short moment, not a loop. A device that asks for less motion gets the glow
 * without anything moving. Nothing here can be tapped or blocks a tap.
 */

const WAVE_MS = 2200;
/** Two swells in 2.2 seconds, and waves this far apart, stays far below the
 *  three flashes a second that can hurt people with photosensitive epilepsy. */
const MIN_GAP_MS = 1600;
const HEARTBEAT = [
  { opacity: 0, offset: 0 },
  { opacity: 1, offset: 0.18 },
  { opacity: 0.35, offset: 0.4 },
  { opacity: 0.85, offset: 0.58 },
  { opacity: 0, offset: 1 },
];
/** Drawing glows costs the processor, so a weak device lights fewer. */
const MAX_GLOWING = 24;
const MAX_GLOWING_LITE = 6;

function wantsStillness(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** The cards and buttons on screen beat with the wave. */
function beatTheScreen(still: boolean) {
  const most = isLite() ? MAX_GLOWING_LITE : MAX_GLOWING;
  let lit = 0;
  for (const el of document.querySelectorAll<HTMLElement>('nav, header, .bg-card, .bg-primary')) {
    if (lit >= most) break;
    const box = el.getBoundingClientRect();
    if (box.width < 32 || box.height < 24 || box.bottom < 0 || box.top > window.innerHeight) continue;
    lit += 1;
    const glow = '0 0 0 2px hsl(var(--primary) / 0.8), 0 0 28px hsl(var(--primary) / 0.55)';
    const none = '0 0 0 0 hsl(var(--primary) / 0), 0 0 0 hsl(var(--primary) / 0)';
    el.animate({ boxShadow: [none, glow, none, glow, none] }, { duration: WAVE_MS, easing: 'ease-in-out' });
    // Bars hold fixed children, which a scaled parent would drag along.
    if (!still && !el.matches('nav, header') && !el.querySelector('nav, header')) {
      el.animate({ scale: ['1', '1.02', '1', '1.012', '1'] }, { duration: WAVE_MS, easing: 'ease-in-out' });
    }
  }
}

export const PulseWave = memo(function PulseWave() {
  const glowRef = useRef<HTMLDivElement>(null);
  const ringsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let tap: { x: number; y: number } | null = null;
    let lastAt = -MIN_GAP_MS;
    let waiting: number | null = null;
    let waitingMine = false;

    const wave = (mine: boolean) => {
      lastAt = performance.now();
      if (document.hidden) return;
      const still = wantsStillness();
      const at = mine && tap ? tap : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      glowRef.current?.animate(HEARTBEAT, { duration: WAVE_MS, easing: 'ease-in-out' });
      if (!still && ringsRef.current) {
        ringsRef.current.style.left = `${at.x}px`;
        ringsRef.current.style.top = `${at.y}px`;
        Array.from(ringsRef.current.children).forEach((ring, i) => {
          ring.animate(
            [
              { transform: 'scale(0.02)', opacity: 0 },
              { transform: 'scale(0.12)', opacity: 1, offset: 0.12 },
              { transform: 'scale(1)', opacity: 0 },
            ],
            { duration: WAVE_MS - 500, delay: i * 250, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
          );
        });
      }
      beatTheScreen(still);
      if (mine) {
        try {
          navigator.vibrate?.([14, 90, 22]);
        } catch {
          /* no vibration here */
        }
      }
    };

    const onDown = (e: PointerEvent) => {
      tap = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointerdown', onDown, { passive: true, capture: true });

    // A burst becomes a steady beat: one wave now, one more when the gap is up.
    const stop = onPulse((pulse) => {
      if (waiting !== null) {
        // Your own tap is never lost in somebody else's burst.
        waitingMine = waitingMine || pulse.mine;
        return;
      }
      const wait = lastAt + MIN_GAP_MS - performance.now();
      if (wait <= 0) wave(pulse.mine);
      else {
        waitingMine = pulse.mine;
        waiting = window.setTimeout(() => {
          waiting = null;
          wave(waitingMine);
        }, wait);
      }
    });

    return () => {
      stop();
      window.removeEventListener('pointerdown', onDown, { capture: true });
      if (waiting !== null) window.clearTimeout(waiting);
    };
  }, []);

  return createPortal(
    <div aria-hidden="true" data-pulse-wave="" className="pointer-events-none fixed inset-0 overflow-hidden" style={{ zIndex: 2147483000 }}>
      <div
        ref={glowRef}
        className="absolute inset-0 opacity-0"
        style={{
          boxShadow: 'inset 0 0 0 3px hsl(var(--primary) / 0.9), inset 0 0 110px 12px hsl(var(--primary) / 0.6)',
          background: 'radial-gradient(circle at center, hsl(var(--primary) / 0.12), transparent 70%)',
        }}
      />
      <div ref={ringsRef} className="absolute h-0 w-0">
        {[0, 1, 2].map((ring) => (
          <span
            key={ring}
            className="absolute rounded-full opacity-0"
            style={{
              width: '240vmax',
              height: '240vmax',
              left: '-120vmax',
              top: '-120vmax',
              background:
                'radial-gradient(closest-side, transparent 76%, hsl(var(--primary) / 0.55) 90%, hsl(var(--primary) / 0.9) 97%, transparent 100%)',
            }}
          />
        ))}
      </div>
    </div>,
    document.body,
  );
});

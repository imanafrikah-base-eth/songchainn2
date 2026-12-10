import { useEffect, useState } from 'react';
import { onLiteChange, prefersLessMotion } from '@/lib/liteMode';

/** True when the device asks for less motion or light mode is on (see src/lib/liteMode.ts). */
export function usePrefersReducedMotion(): boolean {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setPrefersReducedMotion(prefersLessMotion());
    apply();
    media.addEventListener('change', apply);
    const off = onLiteChange(apply);
    return () => {
      media.removeEventListener('change', apply);
      off();
    };
  }, []);

  return prefersReducedMotion;
}

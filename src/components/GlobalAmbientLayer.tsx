import { memo } from 'react';
import { motion } from 'framer-motion';
import { usePlayerState } from '@/context/PlayerContext';

interface GlobalAmbientLayerProps {
  prefersReducedMotion: boolean;
}

export const GlobalAmbientLayer = memo(function GlobalAmbientLayer({
  prefersReducedMotion,
}: GlobalAmbientLayerProps) {
  const { isPlaying } = usePlayerState();
  const baseOpacity = isPlaying ? [0.5, 0.8, 0.5] : 0.35;
  const shouldLoop = isPlaying && !prefersReducedMotion;

  return (
    <div className="fixed inset-0 -z-10 pointer-events-none overflow-hidden">
      <motion.div
        className="absolute inset-0 gradient-ambient"
        animate={{
          opacity: baseOpacity,
          scale: shouldLoop ? [1, 1.04, 1] : 1,
        }}
        transition={
          shouldLoop
              ? { duration: 6, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.3 }
        }
      />
    </div>
  );
});

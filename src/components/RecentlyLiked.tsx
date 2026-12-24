import { AnimatePresence, motion } from 'framer-motion';
import { Heart } from 'lucide-react';
import { SongCard } from '@/components/SongCard';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import type { Song } from '@/data/musicData';

/**
 * The last three songs anyone on SONGCHAINN liked, newest first. A new like
 * slides in at the front and the oldest of the three drops off.
 */
export function RecentlyLiked({ songs }: { songs: Song[] }) {
  const lessMotion = usePrefersReducedMotion();
  if (songs.length === 0) return null;

  return (
    <section aria-labelledby="recently-liked-heading">
      <div className="mb-3 sm:mb-4">
        <div className="flex items-center gap-2">
          <Heart className="h-4 w-4 sm:h-5 sm:w-5 fill-primary text-primary" />
          <h2 id="recently-liked-heading" className="font-heading text-xl sm:text-2xl font-semibold text-foreground">
            Recently Liked
          </h2>
        </div>
        <p className="mt-1 text-xs sm:text-sm text-muted-foreground">The last three songs to get a heart.</p>
      </div>
      <ul className="grid gap-1 xl:grid-cols-3 xl:gap-x-6">
        <AnimatePresence initial={false} mode="popLayout">
          {songs.map((song) => (
            <motion.li
              key={song.id}
              layout={lessMotion ? false : 'position'}
              initial={lessMotion ? false : { opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: lessMotion ? 0 : 0.2 } }}
              transition={{ duration: lessMotion ? 0 : 0.35, ease: [0.4, 0, 0.2, 1] }}
              className="min-w-0"
            >
              <SongCard song={song} variant="compact" />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

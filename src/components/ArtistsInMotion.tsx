import { memo, useMemo } from 'react';
import { thumb } from '@/lib/img';
import { cn } from '@/lib/utils';

type Face = { id: string; name: string; image?: string };

interface ArtistsInMotionProps {
  faces: Face[];
  className?: string;
}

/**
 * The Daily Mix card's picture: the artists themselves, on a slow moving wall.
 * Columns of portraits drift in opposite directions, so the card feels alive
 * without anything flashing. Each column is its list twice over, and the
 * animation moves exactly half its height, so the loop has no seam.
 * Reduced motion gets the same wall, standing still.
 */
export const ArtistsInMotion = memo(function ArtistsInMotion({ faces, className }: ArtistsInMotionProps) {
  const columns = useMemo(() => {
    const withPhoto = faces.filter((f) => !!f.image);
    if (withPhoto.length < 5) return [];
    // Five narrow columns on wide cards (more faces, smaller), three on a phone.
    const count = 5;
    const cols: Face[][] = Array.from({ length: count }, () => []);
    // Each column needs enough tiles to overfill the card height before doubling.
    const perCol = Math.max(4, Math.ceil(withPhoto.length / count));
    for (let c = 0; c < count; c++) {
      for (let i = 0; i < perCol; i++) {
        cols[c].push(withPhoto[(c + i * count) % withPhoto.length]);
      }
    }
    return cols;
  }, [faces]);

  if (columns.length === 0) return null;

  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-y-0 right-0 -z-10 overflow-hidden opacity-45 sm:opacity-100',
        // Fades into the card itself, whatever colour the card is: clear where the words sit, full at the far edge.
        '[mask-image:linear-gradient(to_right,transparent,rgba(0,0,0,0.55)_45%,black)]',
        className,
      )}
    >
      <div className="flex h-full gap-1.5 px-1.5 [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)]">
        {columns.map((col, c) => (
          <div key={c} className={cn('min-w-0 flex-1', c % 2 === 1 && '-mt-12', c >= 3 && 'hidden sm:block')}>
            <div
              className={cn(
                'flex flex-col motion-reduce:animate-none',
                c % 2 === 0 ? 'animate-drift-up' : 'animate-drift-down',
              )}
              style={{ animationDuration: `${34 + c * 9}s` }}
            >
              {[...col, ...col].map((f, i) => (
                // Spacing lives inside each tile, not as a flex gap, so half the
                // column is exactly one loop and the wrap never jumps.
                <div key={`${f.id}-${i}`} className="pb-1.5">
                <img
                  src={thumb(f.image, 120)}
                  alt=""
                  loading="eager"
                  decoding="async"
                  className="aspect-[3/4] w-full rounded-lg object-cover saturate-[0.85]"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {/* A light dim so the faces sit behind the buttons, never compete with them. */}
      <div className="absolute inset-0 bg-background/25" />
    </div>
  );
});

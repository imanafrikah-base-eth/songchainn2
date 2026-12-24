import { useState } from 'react';
import { Play, type LucideIcon } from 'lucide-react';
import { Hint } from '@/components/Hint';
import { SongCard } from '@/components/SongCard';
import { Button } from '@/components/ui/button';
import { cn, compactCount } from '@/lib/utils';
import type { Song } from '@/data/musicData';

export interface ChartRow {
  song: Song;
  /** The plays that gave the song its place. */
  count: number;
}

/** How many rows a phone shows before "Show all". Large screens show every row. */
const PHONE_ROWS = 5;

/**
 * One numbered chart, with the plays that ranked each song under its number.
 * Home puts two of these on screen together, so each one says what it counts.
 */
export function SongChart({
  id,
  title,
  icon: Icon,
  line,
  live = false,
  hint,
  rows,
  emptyLine,
  playingSongId,
  onPlayAll,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  /** What the chart counts, in a few words. */
  line: string;
  /** Shows the moving dot, for a chart that fills while you watch. */
  live?: boolean;
  hint: string;
  rows: ChartRow[];
  emptyLine: string;
  playingSongId?: string;
  onPlayAll: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const headingId = `${id}-heading`;
  const listId = `${id}-list`;

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-3 sm:mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0 text-primary" />
            <h2 id={headingId} className="truncate font-heading text-xl sm:text-2xl font-semibold text-foreground">
              {title}
            </h2>
            <Hint label={`What ${title} means`}>{hint}</Hint>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs sm:text-sm text-muted-foreground">
            {live && (
              <span className="relative flex h-1.5 w-1.5 flex-shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:hidden" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
              </span>
            )}
            {line}
          </p>
        </div>
        {rows.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            className="h-10 flex-shrink-0 rounded-full px-4 text-xs"
            aria-label={`Play all of ${title}`}
            onClick={onPlayAll}
          >
            <Play className="mr-1.5 h-3.5 w-3.5 fill-current" />
            Play all
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {emptyLine}
        </p>
      ) : (
        <>
          <ol id={listId} className="grid gap-y-1">
            {rows.map(({ song, count }, index) => (
              <li
                key={song.id}
                className={cn(
                  'flex min-w-0 items-center gap-1 sm:gap-2',
                  index >= PHONE_ROWS && !showAll && 'hidden lg:flex',
                )}
              >
                <div className="flex w-9 sm:w-11 flex-shrink-0 flex-col items-center leading-none">
                  <span
                    className={cn(
                      'font-heading text-2xl sm:text-3xl font-bold tabular-nums',
                      playingSongId === song.id
                        ? 'text-primary'
                        : index < 3
                          ? 'text-foreground'
                          : 'text-muted-foreground/70',
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="mt-1 whitespace-nowrap text-[9px] sm:text-[10px] tabular-nums text-muted-foreground">
                    {compactCount(count)} {count === 1 ? 'play' : 'plays'}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <SongCard song={song} index={index} variant="compact" />
                </div>
              </li>
            ))}
          </ol>
          {rows.length > PHONE_ROWS && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls={listId}
              onClick={() => setShowAll((open) => !open)}
              className="mt-2 min-h-11 w-full rounded-full border border-border text-xs font-medium text-muted-foreground transition-colors hover:text-foreground lg:hidden"
            >
              {showAll ? 'Show less' : `Show all ${rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useProfilePath } from '@/hooks/useProfilePath';
import { cn } from '@/lib/utils';
import { resolveNavGroups, isGroupActive } from './navGroups';

/**
 * The pages beside this one, as a quiet line of words under the top bar.
 *
 * Tapping Music or Community in the bottom bar used to open a pop-up to pick
 * from. It goes straight to the page now, and its neighbours are here.
 * Phone and tablet only: the desktop rail already lists every one of them.
 */
export function GroupTabs() {
  const { pathname } = useLocation();
  const { user, isArtist } = useAuth();
  const profilePath = useProfilePath();
  if (!user) return null;
  const group = resolveNavGroups(profilePath, Boolean(isArtist)).find((g) => g.id !== 'you' && isGroupActive(g, pathname));
  if (!group) return null;

  return (
    <nav
      aria-label={`${group.label} pages`}
      className="scrollbar-hide relative z-20 flex overflow-x-auto border-b border-border/50 bg-background px-2 lg:hidden"
    >
      {group.items.map((item) => {
        const here = pathname === item.path;
        return (
          <Link
            key={item.path}
            to={item.path}
            aria-current={here ? 'page' : undefined}
            className={cn(
              'relative flex h-11 shrink-0 items-center px-3 text-sm font-semibold transition-colors',
              here ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {item.label}
            {here && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary" aria-hidden="true" />}
          </Link>
        );
      })}
    </nav>
  );
}

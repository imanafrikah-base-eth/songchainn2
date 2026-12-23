import { Fragment } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useProfilePath } from '@/hooks/useProfilePath';
import { useRoomOnlineCount } from '@/hooks/useRoomOnlineCount';
import { cn } from '@/lib/utils';
import { NAV_HOME, resolveNavGroups, type NavLeaf } from './navGroups';

/**
 * The desktop side menu. It takes over at the `lg:` width where the bottom bar
 * leaves. Every place has its word under its icon and is one click away; it
 * used to be four bare icons that opened pop-ups.
 *
 * Inbox is beside the bell, and DJ Shuffle, Studio, Install and About are in
 * the account menu, so this list fits a laptop screen without scrolling.
 */
const ON_RAIL = new Set(['/discover', '/playlists', '/room', '/social', '/community', '/wavewarz-africa']);

export function NavRail({ fullHeight = false }: { fullHeight?: boolean }) {
  const { pathname } = useLocation();
  const { user, isArtist } = useAuth();
  const roomOnlineCount = useRoomOnlineCount({ roomId: 'global', viewerUserId: user?.id });
  const profilePath = useProfilePath();
  const groups = resolveNavGroups(profilePath, Boolean(isArtist));

  const sections: NavLeaf[][] = [
    [NAV_HOME, ...groups[0].items.filter((item) => ON_RAIL.has(item.path))],
    groups[1].items.filter((item) => ON_RAIL.has(item.path)),
    groups[2].items.filter((item) => item.path === profilePath),
  ];

  return (
    <nav
      aria-label="Main"
      className={cn(
        'scrollbar-hide fixed bottom-0 left-0 z-30 hidden w-20 flex-col items-center gap-0.5 overflow-y-auto border-r border-border/50 bg-background py-3 lg:flex',
        fullHeight ? 'top-0' : 'top-16',
      )}
    >
      {sections.map((items, index) => (
        <Fragment key={index}>
          {index > 0 && <span className="my-1.5 h-px w-8 shrink-0 bg-border/70" aria-hidden="true" />}
          {items.map((item) => (
            <RailLink
              key={item.path}
              item={item}
              active={pathname === item.path}
              live={item.path === '/room' ? roomOnlineCount : 0}
            />
          ))}
        </Fragment>
      ))}
    </nav>
  );
}

function RailLink({ item, active, live }: { item: NavLeaf; active: boolean; live: number }) {
  return (
    <Link
      to={item.path}
      title={item.description}
      aria-current={active ? 'page' : undefined}
      aria-label={live > 0 ? `${item.label}, ${live} listening` : item.label}
      className={cn(
        'flex h-[54px] w-[68px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
      )}
    >
      <span className="relative">
        <item.icon className={cn('h-5 w-5', active && 'text-primary')} strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
        {live > 0 && (
          <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-background" aria-hidden="true" />
        )}
      </span>
      <span className="text-[11px] font-semibold leading-none">{item.short ?? item.label}</span>
    </Link>
  );
}

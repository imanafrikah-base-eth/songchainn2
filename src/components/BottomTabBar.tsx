import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Sparkles, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useProfilePath } from '@/hooks/useProfilePath';
import { useRoomOnlineCount } from '@/hooks/useRoomOnlineCount';
import { NAV_HOME, resolveNavGroups, isGroupActive } from './navGroups';

/**
 * Five tabs, and every one goes straight to its page. Music and Community
 * show their neighbouring pages in a line under the top bar (GroupTabs).
 *
 * It sits under every panel and dialog (z-50 and up), and over the page.
 *
 * It stays put while a song plays: the mini player sits on top of it
 * (index.css, body[data-dock='on'] .player-bar) instead of replacing it, so
 * there is always a way to move around.
 */
export function BottomTabBar() {
  const { pathname } = useLocation();
  const { user, isArtist } = useAuth();
  const roomOnlineCount = useRoomOnlineCount({ roomId: 'global', viewerUserId: user?.id });
  const profilePath = useProfilePath();
  const [music, community, you] = resolveNavGroups(profilePath, Boolean(isArtist));

  const hidden = pathname === '/install';
  // While the dock is up, Mo$ha is one of its tabs and the floating tab hides
  // (index.css, body[data-dock='on']), so nothing sits over the page.
  useEffect(() => {
    if (hidden) return;
    document.body.dataset.dock = 'on';
    return () => {
      delete document.body.dataset.dock;
    };
  }, [hidden]);

  if (hidden) return null;

  return (
    <nav aria-label="Main" className="fixed bottom-0 left-0 right-0 z-[45] pointer-events-none lg:hidden">
      {/* 58px + 8px sits inside the 72px every page already keeps free
          (.pb-chrome). Blur is allowed here: this is fixed chrome over
          scrolling content. */}
      <div className="px-3 pb-[calc(env(safe-area-inset-bottom,0px)+8px)]">
        <div className="pointer-events-auto mx-auto flex h-[58px] max-w-md items-center rounded-[20px] border border-border/70 bg-background/90 px-1 shadow-float backdrop-blur-xl">
          <Tab to={NAV_HOME.path} icon={NAV_HOME.icon} label={NAV_HOME.label} active={pathname === NAV_HOME.path} />
          <Tab
            to={music.items[0].path}
            icon={music.icon}
            label={music.label}
            active={isGroupActive(music, pathname)}
            live={roomOnlineCount}
          />
          {/* Search lives in the top bar on every page, so this slot is
              Mo$ha's: he used to float over the page and cover controls. */}
          <button
            type="button"
            aria-label="Open Mo$ha"
            onClick={() => window.dispatchEvent(new CustomEvent('songchainn:open-mosha'))}
            className={cn(TAB, 'text-muted-foreground hover:text-foreground')}
          >
            <Sparkles className="h-[22px] w-[22px]" aria-hidden="true" />
            <span className={LABEL}>Mo$ha</span>
          </button>
          <Tab to="/community" icon={community.icon} label={community.label} active={isGroupActive(community, pathname)} />
          <Tab to={profilePath} icon={you.icon} label={you.label} active={isGroupActive(you, pathname)} />
        </div>
      </div>
    </nav>
  );
}

const TAB =
  'relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl transition-[color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const LABEL = 'text-[11px] font-semibold leading-none';

function Tab({
  to,
  icon: Icon,
  label,
  active,
  live = 0,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  active: boolean;
  /** How many are in The Room. Shown as a dot; the number is on the page. */
  live?: number;
}) {
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      aria-label={live > 0 ? `${label}, ${live} listening in The Room` : label}
      className={cn(TAB, active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
    >
      {active && (
        <motion.span
          layoutId="bottom-tab-indicator"
          aria-hidden
          className="absolute inset-x-1.5 inset-y-1.5 rounded-[14px] bg-secondary"
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        />
      )}
      <span className="relative">
        <Icon className={cn('h-[22px] w-[22px]', active && 'text-primary')} strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
        {live > 0 && (
          <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-background" aria-hidden="true" />
        )}
      </span>
      <span className={cn('relative', LABEL)}>{label}</span>
    </Link>
  );
}

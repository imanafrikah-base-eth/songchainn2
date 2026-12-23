import { useProfilePath } from '@/hooks/useProfilePath';
import { serviceWorkerAvailable } from '@/lib/native';
import { useState, useEffect } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Menu, X, Search, RefreshCw, MessageSquare } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { applyAppUpdate, subscribeAppUpdate, getAppUpdate } from '@/lib/appUpdate';
import { useAuth } from '@/context/AuthContext';
import { useRoomOnlineCount } from '@/hooks/useRoomOnlineCount';
import { useSafePlayerState, usePlayerActions } from '@/context/PlayerContext';
const logo = '/songchainn-logo.webp';
import { NotificationDropdown } from '@/components/NotificationDropdown';
import { useInboxUnread, useMarkInboxSeen } from '@/hooks/useInboxUnread';
import { NavRail } from '@/components/NavRail';
import { useSwipeNavigation } from '@/hooks/useSwipeNavigation';
import { InviteFriends } from '@/components/InviteFriends';
import { SearchModal } from '@/components/SearchModal';
import { SuggestionDialog } from '@/components/SuggestionDialog';
import { ReportBug } from '@/components/ReportBug';
import { WalletChip } from '@/components/WalletChip';
import { PulseAlert } from '@/components/PulseAlert';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AccountMenu, MyAvatar } from '@/components/AccountMenu';
import { GroupTabs } from '@/components/GroupTabs';

export function Navigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const inboxUnread = useInboxUnread();
  const markInboxSeen = useMarkInboxSeen();
  const [showInvite, setShowInvite] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [showSuggestionDialog, setShowSuggestionDialog] = useState(false);
  const [showBugReport, setShowBugReport] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);

  /* The drawer covers the right edge, which is where Mo$ha's tab lives. It
     says so on the body so the tab can step out of the way rather than
     sitting on top of the menu. */
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.dataset.menuOpen = mobileMenuOpen || showMore ? 'true' : 'false';
    return () => { document.body.dataset.menuOpen = 'false'; };
  }, [mobileMenuOpen, showMore]);
  const [showOfflineSaveAnnouncement, setShowOfflineSaveAnnouncement] = useState(false);
  const [showProfilePhotoAnnouncement, setShowProfilePhotoAnnouncement] = useState(false);
  const playerState = useSafePlayerState();
  const roomUsername = (() => {
    if (!user?.id) return null;
    try {
      return localStorage.getItem(`room_username:${user.id}`) || (user.email ? user.email.split('@')[0] : null) || 'Guest';
    } catch {
      return (user.email ? user.email.split('@')[0] : null) || 'Guest';
    }
  })();
  const roomOnlineCount = useRoomOnlineCount({
    roomId: 'global',
    viewerUserId: user?.id,
    isListening: Boolean(playerState?.isRoomMode),
    username: roomUsername,
  });
  const { showRoom } = usePlayerActions();
  const profilePath = useProfilePath();
  const showReturnToRoom =
    Boolean(playerState?.isRoomMode) && Boolean(playerState?.isRoomHidden) && location.pathname !== '/room';

  useEffect(() => {
    // Saving a song for offline play only exists for a signed-in listener in
    // the installed app, with the service worker switched on, and only after
    // the song has played once. Everyone else was told it worked when it
    // could not, so the note waits for the one person it is true for.
    if (!user) return;
    if (!serviceWorkerAvailable()) return;
    let installed = false;
    try {
      installed =
        window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    } catch {
      installed = false;
    }
    if (!installed) return;
    try {
      const key = 'offline-save-announcement-v1';
      const hasSeen = localStorage.getItem(key);
      if (!hasSeen) {
        setShowOfflineSaveAnnouncement(true);
        localStorage.setItem(key, 'shown');
      }
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error('Failed to read offline save announcement state', error);
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    try {
      const key = 'songchainn_show_profile_photo_hint';
      const value = localStorage.getItem(key);
      if (value === '1') {
        setShowProfilePhotoAnnouncement(true);
        localStorage.setItem(key, 'shown');
      }
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error('Failed to read profile photo announcement state', error);
      }
    }
  }, [user]);

  // Enable swipe gestures for mobile navigation
  useSwipeNavigation();

  // The same list on a phone and on a desktop. See AccountMenu.
  const menuActions = {
    onInvite: () => setShowInvite(true),
    onSuggest: () => setShowSuggestionDialog(true),
    onReport: () => setShowBugReport(true),
  };

  return (
    <>
      <header className="sticky top-0 z-40 glass-surface border-b border-border/50">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-5 lg:max-w-none">
          <div className="flex items-center justify-between h-14 sm:h-16 gap-2">
            {/* Logo - always visible */}
            <Link to="/" className="flex min-h-11 min-w-11 items-center gap-2 flex-shrink-0 group">
              <motion.img
                src={logo}
                alt="$ongChainn"
                className="w-8 h-8 sm:w-9 sm:h-9 object-contain"
                whileHover={{ scale: 1.05, rotate: 5 }}
                transition={{ type: 'spring', stiffness: 400 }}
              />
              <span className="hidden sm:block font-heading font-bold text-sm sm:text-base text-foreground group-hover:text-primary transition-colors">
                $ongChainn
              </span>
            </Link>

            {/* On a desktop, search is a field-shaped button beside the logo. */}
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="ml-6 mr-auto hidden h-10 w-full max-w-sm items-center gap-2.5 rounded-full border border-border bg-secondary/50 px-4 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground lg:inline-flex"
              aria-label="Search songs and artists"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span className="truncate">Search songs and artists</span>
            </button>

            {/* One line, always. Nothing here may wrap or shrink, so the menu
                button can never be pushed off the right edge of a phone
                (founder, 15 Sep 2026). */}
            <div className="flex min-w-0 flex-nowrap items-center gap-0.5 sm:gap-1.5 [&>*]:shrink-0">
              <button
                type="button"
                onClick={() => setIsSearchOpen(true)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground lg:hidden"
                aria-label="Search"
                title="Search songs, artists and catalogues"
              >
                <Search className="h-5 w-5" />
              </button>
              {/* On a phone the player bar at the bottom already carries the way
                  back to the Room, so the top bar keeps its room for the menu. */}
              {showReturnToRoom && (
                <motion.button
                  onClick={() => {
                    showRoom();
                    navigate('/room');
                  }}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                  aria-label={`Back to the Room, ${roomOnlineCount} listening`}
                  className="hidden lg:inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl bg-primary/15 pl-2.5 pr-2 text-sm font-semibold text-primary shadow-[0_0_0_1px_hsl(var(--primary)/0.3)]"
                >
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500/70" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                  </span>
                  <span>The Room</span>
                  <span className="rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-bold leading-none text-primary-foreground tabular-nums">
                    {roomOnlineCount}
                  </span>
                </motion.button>
              )}
              {/* The wallet lives in WalletChip below: one chip, not two. */}
              {/* Streak and points, the two numbers worth carrying in the bar */}
              {/* A shared song is the most passed-around surface in the product,
                  and this bar is what renders above it. Without this there was
                  no way in from a share link at all: a stranger played the song,
                  wanted to join, and found nothing to tap. */}
              {!user && (
                <button
                  onClick={() => navigate('/auth')}
                  className="inline-flex items-center h-11 px-5 rounded-full bg-primary text-primary-foreground font-semibold text-sm"
                >
                  Join
                </button>
              )}

              {/* The wallet has its own line in the menu, so on a phone the bar
                  leaves it out. It stays mounted there: this is also what
                  keeps a connected wallet on the account. */}
              <span className="hidden sm:inline-flex">
                <WalletChip />
              </span>

              <UpdateButton />

              {/* The inbox, one tap from anywhere, beside the bell. */}
              {user && (
                <Link
                  to="/inbox"
                  onClick={markInboxSeen}
                  aria-label={inboxUnread > 0 ? `Messages, ${inboxUnread} new` : 'Messages'}
                  title={inboxUnread > 0 ? `Messages, ${inboxUnread} new` : 'Messages'}
                  className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <MessageSquare className="w-5 h-5" />
                  {inboxUnread > 0 && (
                    <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-none text-primary-foreground">
                      {inboxUnread > 9 ? '9+' : inboxUnread}
                    </span>
                  )}
                </Link>
              )}

              <NotificationDropdown />

              {/* One menu at every width: a list under the button on a desktop,
                  a side sheet on a phone. */}
              <Popover open={showMore} onOpenChange={setShowMore}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="ml-1 hidden h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
                    aria-label="Your account and more"
                  >
                    {user ? <MyAvatar className="h-9 w-9" /> : <Menu className="h-5 w-5" />}
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={8}
                  className="scrollbar-thin max-h-[calc(100dvh-5rem)] w-72 overflow-y-auto rounded-xl p-0"
                >
                  <AccountMenu {...menuActions} onClose={() => setShowMore(false)} showMosha />
                </PopoverContent>
              </Popover>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary lg:hidden"
                aria-label="Open the menu"
                aria-expanded={mobileMenuOpen}
              >
                {user ? <MyAvatar className="h-8 w-8" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </div>
      </header>

      <NavRail />
      <GroupTabs />

      {/* Outside the bar: inside it, the invite panel was trapped at the bar's
          own height in the stack and the bottom menu covered it. */}
      <InviteFriends isOpen={showInvite} onClose={() => setShowInvite(false)} />

      <SuggestionDialog open={showSuggestionDialog} onOpenChange={setShowSuggestionDialog} />
      {showBugReport && <ReportBug onClose={() => setShowBugReport(false)} />}
      <SearchModal open={isSearchOpen} onOpenChange={setIsSearchOpen} />

      {showProfilePhotoAnnouncement && (
        <div className="border-b border-border bg-card lg:pl-20">
          <div className="container mx-auto px-3 sm:px-4 py-2 flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm text-foreground">
              You can now update your profile picture and cover photo from your profile.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowProfilePhotoAnnouncement(false);
                  navigate(profilePath);
                }}
                className="text-xs sm:text-sm inline-flex min-h-11 items-center font-semibold text-primary"
              >
                Update now
              </button>
              <button
                type="button"
                onClick={() => setShowProfilePhotoAnnouncement(false)}
                className="text-xs sm:text-sm inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      <PulseAlert />

      {showOfflineSaveAnnouncement && (
        <div className="border-b border-border bg-card lg:pl-20">
          <div className="container mx-auto px-3 sm:px-4 py-2 flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm text-foreground">
              Songs you save on this device play without internet. Play one once, then save it.
            </span>
            <button
              type="button"
              onClick={() => setShowOfflineSaveAnnouncement(false)}
              className="inline-flex min-h-11 items-center px-3 text-xs font-semibold text-primary sm:text-sm"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* The phone and tablet menu. A real dialog: it sits above the bottom bar
          and the player, holds focus, closes on Escape and locks the page. */}
      <DialogPrimitive.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 lg:hidden" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 right-0 z-[60] flex w-[min(20rem,86vw)] flex-col border-l border-border/60 bg-card pt-safe shadow-float outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right lg:hidden"
          >
            <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-2">
              <DialogPrimitive.Title className="text-base font-semibold text-foreground">Menu</DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label="Close the menu"
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </DialogPrimitive.Close>
            </div>
            <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">
              <AccountMenu {...menuActions} onClose={() => setMobileMenuOpen(false)} />
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

/**
 * A newer build is waiting. Stays in the bar after the banner is put away,
 * and goes with the reload that applies the update.
 */
function UpdateButton() {
  const update = useSyncExternalStore(subscribeAppUpdate, getAppUpdate, getAppUpdate);
  if (!update.available) return null;
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      onClick={() => void applyAppUpdate()}
      disabled={update.applying}
      aria-label="Update the app"
      title="A newer version is ready. Tap to load it."
      className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-2.5 text-xs font-semibold text-primary-foreground shadow-glow disabled:opacity-70"
    >
      <RefreshCw className={`h-4 w-4 ${update.applying ? 'animate-spin' : ''}`} />
      {/* The word stays at every size. A lone blue circle in the top bar is
          not something anybody should have to guess (founder, 16 Sep 2026). */}
      <span>{update.applying ? 'Updating' : 'Update'}</span>
    </motion.button>
  );
}

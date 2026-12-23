"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { WORLDS_ENABLED, WORLD_BUILDER_ENABLED } from "@/lib/features";
import { lazyWithRecovery } from "@/lib/chunkRecovery";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigationType, useNavigate, matchPath } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { PlayerProvider } from "@/context/PlayerContext";
import { EngagementProvider } from "@/context/EngagementContext";
import { OfflineQueueProvider } from "@/hooks/useOfflineQueue";
import { BottomTabBar } from "@/components/BottomTabBar";
import { PoweredByZao } from "@/components/PoweredByZao";
import { BackToTop } from "@/components/BackToTop";
import { ConnectWalletModal } from "@/components/ConnectWalletModal";
import { AgePrompt } from "@/components/AgePrompt";
import { UpdateAvailableBanner } from "@/components/UpdateAvailableBanner";
import { LiveCelebrationHost } from "@/components/studio/LiveCelebration";
import { PointsMilestones } from "@/components/PointsMilestones";
import { RoomPresenceKeeper } from "@/components/RoomPresenceKeeper";
import { RoomTimelineSync } from "@/components/RoomTimelineSync";
import { RoomCues } from "@/components/RoomCues";
import { GlobalAmbientLayer } from "@/components/GlobalAmbientLayer";
import { PulseRipple } from "@/components/PulseRipple";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
const VibeAgent = lazyWithRecovery(() => import("@/components/VibeAgent").then(m => ({ default: m.VibeAgent })));
// The play-triggered follow/next-track cards are gone; earning a Day One is the one moment that shows a card.
const DayOneMoment = lazyWithRecovery(() => import("@/components/dayones/DayOneMoment").then(m => ({ default: m.DayOneMoment })));
import { useUserPresence } from "@/hooks/useUserPresence";
import { FarcasterProvider, useFarcasterContext } from "@/context/FarcasterContext";
import { FacebookProvider } from "@/context/FacebookContext";
import { supabase } from "@/integrations/supabase/client";
// Lazy load pages for better initial load performance
const Home = lazyWithRecovery(() => import("./pages/Home"));
const Discover = lazyWithRecovery(() => import("./pages/Discover"));
const Artists = lazyWithRecovery(() => import("./pages/Artists"));
const ArtistDetail = lazyWithRecovery(() => import("./pages/ArtistDetail"));
const CatalogDetail = lazyWithRecovery(() => import("./pages/CatalogDetail"));
const SongDetail = lazyWithRecovery(() => import("./pages/SongDetail"));
const PlaylistDetail = lazyWithRecovery(() => import("./pages/PlaylistDetail"));
const Playlists = lazyWithRecovery(() => import("./pages/Playlists"));
const Marketplace = lazyWithRecovery(() => import("./pages/Marketplace"));
const Wallet = lazyWithRecovery(() => import("./pages/Wallet"));
const Admin = lazyWithRecovery(() => import("./pages/Admin"));
const Auth = lazyWithRecovery(() => import("./pages/Auth"));
const Onboarding = lazyWithRecovery(() => import("./pages/Onboarding"));
const NameStep = lazyWithRecovery(() => import("./components/NameStep"));
const Profile = lazyWithRecovery(() => import("./pages/Profile"));
const Social = lazyWithRecovery(() => import("./pages/Social"));
const Community = lazyWithRecovery(() => import("./pages/Community"));
const AudienceProfile = lazyWithRecovery(() => import("./pages/AudienceProfile"));
const Install = lazyWithRecovery(() => import("./pages/Install"));
const NotFound = lazyWithRecovery(() => import("./pages/NotFound"));
const ResetPassword = lazyWithRecovery(() => import("./pages/ResetPassword"));
const Room = lazyWithRecovery(() => import("./pages/Room"));
const About = lazyWithRecovery(() => import("./pages/About"));
const Leaderboard = lazyWithRecovery(() => import("./pages/Leaderboard"));
const DayOnes = lazyWithRecovery(() => import("./pages/DayOnes"));
const WaveWarzBattleZoneFeature = lazyWithRecovery(() => import("./pages/WaveWarzBattleZoneFeature"));
const DjShuffle = lazyWithRecovery(() => import("./pages/DjShuffle"));
const Inbox = lazyWithRecovery(() => import("./pages/Inbox"));
const BetterCallZaal = lazyWithRecovery(() => import("./pages/BetterCallZaal"));
const SlugResolver = lazyWithRecovery(() => import("./pages/SlugResolver"));
const World = lazyWithRecovery(() => import("./pages/World"));
const Worlds = lazyWithRecovery(() => import("./pages/Worlds"));
const WorldBuilder = lazyWithRecovery(() => import("@/pages/WorldBuilder"));
const Studio = lazyWithRecovery(() => import("./pages/Studio"));
const Launch = lazyWithRecovery(() => import("./pages/Launch"));
const NftLauncher = lazyWithRecovery(() => import("./pages/NftLauncher"));
const ClaimArtist = lazyWithRecovery(() => import("./pages/ClaimArtist"));
const Policy = lazyWithRecovery(() => import("./pages/Policy"));
const DeleteAccountPage = lazyWithRecovery(() => import("./pages/DeleteAccountPage"));
const Licensing = lazyWithRecovery(() => import("./pages/Licensing"));
const Keys = lazyWithRecovery(() => import("./pages/Keys"));
const Console = lazyWithRecovery(() => import("./pages/Console"));


// Loading spinner component
function PageLoader() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function RedirectHandler() {
  const location = useLocation();
  const navigate = useNavigate();

  const redirectPath = useMemo(() => {
    const searchParams = new URLSearchParams(location.search);
    const r = searchParams.get('r');
    if (!r) return null;
    if (!r.startsWith('/')) return null;
    return r;
  }, [location.search]);

  useEffect(() => {
    if (!redirectPath) return;
    navigate(redirectPath, { replace: true });
  }, [navigate, redirectPath]);

  return null;
}

function AppShell() {
  const location = useLocation();
  const { user } = useAuth();
  const hideChrome = location.pathname.startsWith('/room');
  const isWaveWarzEmbedRoute =
    location.pathname === '/wavewarz-africa/results';
  // Artist Worlds are a full-screen immersive layer with their own chrome
  const isWorldRoute = location.pathname.startsWith('/world/');
  const hideFloatingChrome = hideChrome || isWaveWarzEmbedRoute || isWorldRoute;
  /* The feed is exactly one screen tall and scrolls inside itself. Padding the
     page under it made the document taller than the phone, so the page moved
     and the feed's top bar slid off the top (founder, 15 Sep 2026). */
  const isFullScreenFeed = location.pathname === '/social' || location.pathname.startsWith('/post/');
  /**
   * A live battle room is dense and every row has its own control on the right:
   * approve a speaker, close voting, end the battle. A floating button parked in
   * that corner sits ON TOP of them — it was covering the Approve button on a
   * speaker request, so the host could see the request and not act on it.
   *
   * Only the back-to-top button is dropped here, not the whole chrome. The tab
   * bar is how the host leaves the room, and `/room` already hides everything,
   * so widening that rule would take navigation away rather than give it back.
   */
  const isLiveBattleRoom = /^\/wavewarz-africa\/(room|host\/control)\//.test(location.pathname);
  /* A new page starts at its top. Without this a tap on a tab kept the old
     page's scroll, so you landed at the foot of the next one. Going back keeps
     its place. It runs once the old page has faded, so nothing jumps. */
  const navigationType = useNavigationType();
  const startAtTop = useCallback(() => {
    if (navigationType !== 'POP' && !window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [navigationType]);
  const [isGlobalPulsing, setIsGlobalPulsing] = useState(false);
  const prefersReducedMotion = usePrefersReducedMotion();
  const pulseTimeoutRef = useRef<number | null>(null);

  const triggerGlobalPulse = useCallback((source: string, songId: string | null, senderId: string | null) => {
    if (import.meta.env.DEV) {
      console.log('pulse event received', { source, songId, senderId });
    }
    setIsGlobalPulsing(false);
    window.requestAnimationFrame(() => {
      setIsGlobalPulsing(true);
      if (pulseTimeoutRef.current) {
        window.clearTimeout(pulseTimeoutRef.current);
      }
      pulseTimeoutRef.current = window.setTimeout(() => {
        setIsGlobalPulsing(false);
        // As long as the heartbeat takes. A shorter timer cut the second beat off.
      }, 1800);
    });
  }, []);

  useEffect(() => {
    const channel = supabase.channel('global-pulse-effects');
    const onLocalPulse = (event: Event) => {
      const detail = (event as CustomEvent<{ songId?: string; userId?: string | null }>).detail;
      triggerGlobalPulse('local', detail?.songId ?? null, detail?.userId ?? null);
    };

    /* A stranger's pulse no longer shakes the page underneath somebody who is
       reading, typing or uploading. It arrives as the alert they can tap
       (PulseAlert), which is the thing worth noticing. The shake stays for the
       pulse you sent yourself, as the answer to your own tap. */
    window.addEventListener('songchainn:pulse', onLocalPulse as EventListener);
    return () => {
      window.removeEventListener('songchainn:pulse', onLocalPulse as EventListener);
      if (pulseTimeoutRef.current) {
        window.clearTimeout(pulseTimeoutRef.current);
        pulseTimeoutRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [triggerGlobalPulse, user?.id]);


  return (
    <>
      <div className={hideFloatingChrome || isFullScreenFeed ? '' : 'pb-chrome lg:pb-0'}>
        <GlobalAmbientLayer isGlobalPulsing={isGlobalPulsing} prefersReducedMotion={prefersReducedMotion} />
        {/* Your pulse: a heartbeat from where you tapped (replaced the cyan screen-edge glow, 10 Oct 2026). */}
        <PulseRipple />
        <RedirectHandler />
        <Suspense fallback={<PageLoader />}>
          <AnimatePresence mode="wait" initial={false} onExitComplete={startAtTop}>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -8 }}
              transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
            >
              <Routes location={location}>
                <Route path="/" element={<Home />} />
                <Route path="/discover" element={<Discover />} />
                <Route path="/artists" element={<Artists />} />
                <Route path="/artist/:id" element={<ArtistDetail />} />
                <Route path="/catalog/:id" element={<CatalogDetail />} />
                <Route path="/song/:id" element={<SongDetail />} />
                <Route path="/playlist/:id" element={<PlaylistDetail />} />
                <Route path="/playlists" element={<Playlists />} />
                <Route path="/post/:id" element={<Social />} />
                <Route path="/marketplace" element={<Marketplace />} />
                <Route path="/wallet" element={<Wallet />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/social" element={<Social />} />
                <Route path="/inbox" element={<Inbox />} />
                <Route path="/community" element={<Community />} />
                <Route path="/audience/:userId" element={<AudienceProfile />} />
                <Route path="/about" element={<About />} />
                <Route path="/terms" element={<Policy which="terms" />} />
                  <Route path="/guidelines" element={<Policy which="guidelines" />} />
                <Route path="/console" element={<Console />} />
                {/* Google Play's listing form requires a privacy policy URL. The
                    terms page is titled "Terms of Use and Privacy Notice", so
                    /privacy is an alias onto it. */}
                <Route path="/privacy" element={<Policy which="privacy" />} />
                <Route path="/delete-account" element={<DeleteAccountPage />} />
                <Route path="/license/:songId" element={<Licensing />} />
                <Route path="/license" element={<Licensing />} />
                <Route path="/keys" element={<Keys />} />
                <Route path="/leaderboard" element={<Leaderboard />} />
                <Route path="/day-ones" element={<DayOnes />} />
                <Route path="/studio" element={<Studio />} />
                <Route path="/launch" element={<Launch />} />
                <Route path="/drops/:worldSlug" element={<NftLauncher />} />
                <Route path="/claim" element={<ClaimArtist />} />
                <Route path="/wavewarz-africa/*" element={<WaveWarzBattleZoneFeature />} />
                <Route path="/dj-shuffle" element={<DjShuffle />} />
                <Route path="/install" element={<Install />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="/room" element={<Room />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/bettercallzaal" element={<BetterCallZaal />} />
                {WORLDS_ENABLED && <Route path="/worlds" element={<Worlds />} />}
                {WORLDS_ENABLED && <Route path="/world/:worldSlug" element={<World />} />}
                {WORLD_BUILDER_ENABLED && <Route path="/world-builder" element={<WorldBuilder />} />}
                {WORLD_BUILDER_ENABLED && <Route path="/w/:slug" element={<World />} />}
                {WORLDS_ENABLED && <Route path="/world/:worldSlug/:roomSlug" element={<World />} />}
                <Route path="/auth" element={<Navigate to="/" replace />} />
                <Route path="/not-found" element={<NotFound />} />
                {/* Vanity slug routes — must be after all specific routes */}
                <Route path="/:artistSlug/:songSlug" element={<SlugResolver />} />
                <Route path="/:artistSlug" element={<SlugResolver />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </motion.div>
          </AnimatePresence>
        </Suspense>
        {!hideFloatingChrome && !isLiveBattleRoom && <PageCredit />}
      </div>
      {!hideFloatingChrome && <ErrorBoundary fallback={null}><Suspense fallback={null}><VibeAgent /></Suspense></ErrorBoundary>}
      {!hideFloatingChrome && <ErrorBoundary fallback={null}><Suspense fallback={null}><DayOneMoment /></Suspense></ErrorBoundary>}
      {/* The Phase Two launch announcement has served its purpose. Nothing is
          in beta or in a phase any more; WhatsLive on Home says what is here. */}
      {!hideFloatingChrome && <ErrorBoundary fallback={null}><BottomTabBar /></ErrorBoundary>}
      {/* The way back up a long page. It parks above the tab bar, and it leaves
          the feed alone by nature: that page scrolls its own snap container,
          so the window never moves and this never appears there. */}
      {!hideFloatingChrome && !isLiveBattleRoom && <ErrorBoundary fallback={null}><BackToTop /></ErrorBoundary>}
      {/* Accounts that existed before we asked for a date of birth. The age
          checks fail closed, so without this every one of them quietly loses
          uploads and messaging. */}
      {!hideFloatingChrome && <ErrorBoundary fallback={null}><AgePrompt /></ErrorBoundary>}
      <ErrorBoundary fallback={null}><UpdateAvailableBanner /></ErrorBoundary>
      <ErrorBoundary fallback={null}><LiveCelebrationHost /></ErrorBoundary>
      <ErrorBoundary fallback={null}><ConnectWalletModal /></ErrorBoundary>
      <ErrorBoundary fallback={null}><PointsMilestones /></ErrorBoundary>
      <ErrorBoundary fallback={null}><RoomPresenceKeeper /></ErrorBoundary>
      <ErrorBoundary fallback={null}><RoomTimelineSync /></ErrorBoundary>
      <ErrorBoundary fallback={null}><RoomCues /></ErrorBoundary>
    </>
  );
}

// Routes that are visible to everyone — no auth gate, no auth spinner
const PUBLIC_PATTERNS = [
  '/about', '/artists', '/artist/:id', '/catalog/:id', '/song/:id', '/delete-account', '/license', '/license/:songId', '/keys',
  '/wavewarz-africa', '/wavewarz-africa/*', '/install', '/reset-password', '/bettercallzaal',
  ...(WORLDS_ENABLED ? ['/worlds', '/world/:worldSlug', '/world/:worldSlug/:roomSlug'] : []),
  // A world an artist built and shared is the whole point of building one. It
  // used to fall through to the not-found page for anyone not signed in.
  ...(WORLD_BUILDER_ENABLED ? ['/w/:slug'] : []),
];

function isPublicRoute(pathname: string) {
  return PUBLIC_PATTERNS.some((p) => matchPath(p, pathname));
}

/** Signed-out pages start at their top too. Going back keeps its place. */
function StartAtTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP' && !window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname, navigationType]);
  return null;
}

/** The ZAO credit at the foot of a page. Pages that fill the screen exactly, like
 *  the feed and the inbox, go without it; the menu carries it there. */
const NO_CREDIT = ['/social', '/post/', '/inbox', '/world/', '/w/', '/world-builder', '/room', '/console', '/admin', '/wavewarz-africa/results'];
function PageCredit() {
  const { pathname } = useLocation();
  if (NO_CREDIT.some((p) => pathname.startsWith(p))) return null;
  return (
    <footer className="relative z-10 flex justify-center px-4 py-6">
      <PoweredByZao />
    </footer>
  );
}

// AppContent must be rendered inside AuthProvider and BrowserRouter
function AppContent() {
  const { isAuthenticated, isLoading, needsOnboarding, needsName, user } = useAuth();
  const { isInFarcaster, quickAuthFailed } = useFarcasterContext();
  const location = useLocation();
  useUserPresence(user?.id ?? null, { includeLastSeen: true });

  // Public routes bypass the auth loading spinner — render immediately
  if (isLoading && isPublicRoute(location.pathname)) {
    return (
      <ErrorBoundary>
        <PlayerProvider>
          <EngagementProvider>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/about" element={<About />} />
                <Route path="/terms" element={<Policy which="terms" />} />
                  <Route path="/guidelines" element={<Policy which="guidelines" />} />
                <Route path="/privacy" element={<Policy which="privacy" />} />
                <Route path="/delete-account" element={<DeleteAccountPage />} />
                <Route path="/license/:songId" element={<Licensing />} />
                <Route path="/license" element={<Licensing />} />
                <Route path="/keys" element={<Keys />} />
                <Route path="/artists" element={<Artists />} />
                <Route path="/artist/:id" element={<ArtistDetail />} />
                <Route path="/catalog/:id" element={<CatalogDetail />} />
                <Route path="/song/:id" element={<SongDetail />} />
                <Route path="/wavewarz-africa/*" element={<WaveWarzBattleZoneFeature />} />
                <Route path="/install" element={<Install />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/bettercallzaal" element={<BetterCallZaal />} />
                {WORLDS_ENABLED && <Route path="/worlds" element={<Worlds />} />}
{WORLDS_ENABLED && <Route path="/world/:worldSlug" element={<World />} />}
                {WORLDS_ENABLED && <Route path="/world/:worldSlug/:roomSlug" element={<World />} />}
                <Route path="*" element={<PageLoader />} />
              </Routes>
            </Suspense>
          </EngagementProvider>
        </PlayerProvider>
      </ErrorBoundary>
    );
  }

  if (isLoading) {
    return <PageLoader />;
  }

  // FC mini-app: auto-sign-in is in progress — show a silent loader so the user
  // never sees the Auth/landing page during the one-tap sign-in flow.
  if (!isAuthenticated && isInFarcaster && !quickAuthFailed) {
    return <PageLoader />;
  }

  return (
    <>
      {/* No "turn on notifications" pop-up: nothing sends push yet (see
          usePushNotifications), so asking promised alerts that never came, and on
          the landing it covered the headline (10 Oct 2026). Bring it back with
          the server sender, after a later visit, from the bottom. The bell and
          Settings still work. */}
      {!isAuthenticated ? (
        <ErrorBoundary>
          <PlayerProvider>
            <EngagementProvider>
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  {/* Public routes — accessible without login */}
                  <Route path="/about" element={<About />} />
                  <Route path="/terms" element={<Policy which="terms" />} />
                  <Route path="/guidelines" element={<Policy which="guidelines" />} />
                  <Route path="/privacy" element={<Policy which="privacy" />} />
                <Route path="/delete-account" element={<DeleteAccountPage />} />
                <Route path="/license/:songId" element={<Licensing />} />
                <Route path="/license" element={<Licensing />} />
                <Route path="/keys" element={<Keys />} />
                  <Route path="/artists" element={<Artists />} />
                  <Route path="/artist/:id" element={<ArtistDetail />} />
                  <Route path="/catalog/:id" element={<CatalogDetail />} />
                  <Route path="/song/:id" element={<SongDetail />} />
                  <Route path="/wavewarz-africa/*" element={<WaveWarzBattleZoneFeature />} />
                  <Route path="/install" element={<Install />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route path="/bettercallzaal" element={<BetterCallZaal />} />
                  {WORLDS_ENABLED && <Route path="/worlds" element={<Worlds />} />}
{WORLDS_ENABLED && <Route path="/world/:worldSlug" element={<World />} />}
                  {WORLDS_ENABLED && <Route path="/world/:worldSlug/:roomSlug" element={<World />} />}
                  {WORLD_BUILDER_ENABLED && <Route path="/w/:slug" element={<World />} />}
                  {/* Known auth-required routes → landing */}
                  <Route path="/" element={<Auth />} />
                  <Route path="/discover" element={<Auth />} />
                  <Route path="/social" element={<Auth />} />
                  <Route path="/room" element={<Auth />} />
                  <Route path="/community" element={<Auth />} />
                  <Route path="/profile" element={<Auth />} />
                  <Route path="/playlists" element={<Auth />} />
                  <Route path="/playlist/:id" element={<Auth />} />
                  <Route path="/marketplace" element={<Auth />} />
                  <Route path="/wallet" element={<Auth />} />
                  <Route path="/inbox" element={<Auth />} />
                  <Route path="/dj-shuffle" element={<Auth />} />
                  <Route path="/admin" element={<Auth />} />
                  <Route path="/audience/:userId" element={<Auth />} />
                  <Route path="/post/:id" element={<Auth />} />
                  {/* Shared links used to fall through to a not-found page that
                      redirected itself away before anyone could read it. */}
                  <Route path="/leaderboard" element={<Auth />} />
                  <Route path="/day-ones" element={<Auth />} />
                  <Route path="/studio" element={<Auth />} />
                  <Route path="/launch" element={<Auth />} />
                  <Route path="/drops/:worldSlug" element={<Auth />} />
                  <Route path="/claim" element={<Auth />} />
                  <Route path="/console" element={<Auth />} />
                  <Route path="/not-found" element={<NotFound />} />
                  {/* Vanity slug routes — must be after all specific routes */}
                  <Route path="/:artistSlug/:songSlug" element={<SlugResolver />} />
                  <Route path="/:artistSlug" element={<SlugResolver />} />
                  {/* Unknown routes — show 404, not landing */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
              <StartAtTop />
              <PageCredit />
            </EngagementProvider>
          </PlayerProvider>
        </ErrorBoundary>
      ) : needsOnboarding ? (
        <ErrorBoundary>
          <PlayerProvider>
            <EngagementProvider>
              <Suspense fallback={<PageLoader />}>
                <Onboarding />
              </Suspense>
            </EngagementProvider>
          </PlayerProvider>
        </ErrorBoundary>
      ) : needsName ? (
        <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            <NameStep />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <ErrorBoundary>
          <OfflineQueueProvider>
            <PlayerProvider>
              <EngagementProvider>
                <Suspense fallback={<PageLoader />}>
                  <AppShell />
                </Suspense>
              </EngagementProvider>
            </PlayerProvider>
          </OfflineQueueProvider>
        </ErrorBoundary>
      )}
    </>
  );
}

const App = () => (
  <BrowserRouter>
    <AuthProvider>
      <FarcasterProvider>
        <FacebookProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <AppContent />
          </TooltipProvider>
        </FacebookProvider>
      </FarcasterProvider>
    </AuthProvider>
  </BrowserRouter>
);

export default App;

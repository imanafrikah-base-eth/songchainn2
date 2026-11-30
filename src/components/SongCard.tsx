import { artistPath } from '@/lib/slugRoutes';
import { NewBadge } from '@/components/NewBadge';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArtistName } from '@/components/ArtistName';
import { motion } from 'framer-motion';
import { Play, Pause, Heart, Image as ImageIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Song } from '@/data/musicData';
import { usePlayerState, usePlayerActions, usePlayerTime } from '@/context/PlayerContext';
import { useEngagement } from '@/context/EngagementContext';
import { useSongPopularity, usePulseCounts } from '@/hooks/usePopularity';
import { useSongOwnership } from '@/hooks/useSongOwnership';
import { cn, compactCount, exactCount } from '@/lib/utils';
import { SpinningSongArt } from './SpinningSongArt';
import { ShareSongButton } from './ShareSongButton';
import { SongMenu } from './song/SongMenu';
import { OwnershipBadge } from './OwnershipBadge';
import { OnchainVerifiedBadge } from './OnchainVerifiedBadge';
import { earnedPlacement } from '@/lib/placement';
import { UnlockSongModal } from './UnlockSongModal';
import { useAuth } from '@/context/AuthContext';
import { useOfflineAudio } from '@/hooks/useOfflineAudio';
import { useArtworkColor } from '@/hooks/useArtworkColor';
import { Button } from '@/components/ui/button';
import { getDeferredInstallPrompt, clearDeferredInstallPrompt } from '@/components/DownloadAppBanner';
import { toast } from '@/hooks/use-toast';
import { reallyBroken, thumb } from '@/lib/img';
import { NowPlayingBars } from '@/components/NowPlayingBars';

interface SongCardProps {
  song: Song;
  index?: number;
  variant?: 'default' | 'compact' | 'featured';
}

const NEW_SONG_WINDOW_MS = 1000 * 60 * 60 * 24 * 14;

/**
 * The one subscriber to the player clock, mounted only on the card whose song
 * is playing. PlayerTimeCtx ticks about four times a second, and SongCard used
 * to read it directly, so every card on a page (twenty on an artist page)
 * re-rendered on every tick whenever anything played anywhere. This reports
 * the time into a ref and only wakes the card when the answer that matters
 * (has it played twenty seconds yet) changes.
 */
function PlayerTimeTap({ onTime }: { onTime: (seconds: number) => void }) {
  const { currentTime } = usePlayerTime();
  useEffect(() => {
    onTime(currentTime);
  }, [currentTime, onTime]);
  useEffect(() => () => onTime(0), [onTime]);
  return null;
}


export const SongCard = memo(function SongCard({ song, index = 0, variant = 'default' }: SongCardProps) {
  const { currentSong, isPlaying } = usePlayerState();
  const { playSong, togglePlay } = usePlayerActions();
  const currentTimeRef = useRef(0);
  const [playedEnough, setPlayedEnough] = useState(false);
  const onTime = useCallback((seconds: number) => {
    currentTimeRef.current = seconds;
    const enough = seconds >= 20;
    setPlayedEnough((prev) => (prev === enough ? prev : enough));
  }, []);
  const { toggleLike, isLiked, sendPulse } = useEngagement();
  const { data: popularityData } = useSongPopularity();
  const { data: pulseCounts } = usePulseCounts();
  const { user } = useAuth();
  const { cacheSong, isSongCached, cachingInProgress, isOnline, isInstalled } = useOfflineAudio();
  const navigate = useNavigate();
  
  // Song ownership for token-gated songs
  const {
    status: ownershipStatus,
    offlinePlaysRemaining,
    previewSecondsRemaining,
    unlockSong,
    coinAddress,
  } = useSongOwnership(song.id);

  // The badge is a claim, not a fact about the wallet: it says this record is
  // finished. A raw-tier track keeps its coin and loses the badge.
  const showOnchainBadge = Boolean(coinAddress) && earnedPlacement(song);
  
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [walletAddress, setWalletAddress] = useState<string | undefined>(user?.user_metadata?.wallet_address);
  const [coverImageFailed, setCoverImageFailed] = useState(false);

  const isCurrentSong = currentSong?.id === song.id;
  const { color: artworkColor } = useArtworkColor(isCurrentSong ? song.coverImage : undefined);
  const artworkGlowStyle = isCurrentSong && artworkColor
    ? ({ '--artwork-glow': artworkColor } as React.CSSProperties)
    : undefined;
  const liked = isLiked(song.id);
  const isTokenGated = song.isTokenGated;
  const isSaved = isSongCached(song.id);
  const isSaving = cachingInProgress === song.id;
  const hasPlayedEnoughToSave = isCurrentSong && playedEnough;
  const isNewSong = (() => {
    if (!song.addedAt) return false;
    const ts = new Date(song.addedAt).getTime();
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < NEW_SONG_WINDOW_MS;
  })();
  
  const totalLikes = useMemo(() => {
    const songData = popularityData?.find(p => p.song_id === song.id);
    return songData?.like_count || 0;
  }, [popularityData, song.id]);
  const totalStreams = useMemo(() => {
    const songData = popularityData?.find(p => p.song_id === song.id);
    return songData?.play_count || 0;
  }, [popularityData, song.id]);

  const totalPulses = useMemo(() => {
    const pulseData = pulseCounts?.find(p => p.song_id === song.id);
    return pulseData?.pulse_count || 0;
  }, [pulseCounts, song.id]);

  const handleWalletConnected = useCallback((address: string) => {
    setWalletAddress(address);
  }, []);

  const handlePlay = useCallback(() => {
    if (isCurrentSong) {
      togglePlay();
    } else {
      playSong(song);
    }
  }, [isCurrentSong, togglePlay, playSong, song]);

  const handleLike = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    toggleLike(song.id);
  }, [toggleLike, song.id]);

  const handlePulseClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isCurrentSong) {
      playSong(song);
    }
    sendPulse(song.id, isCurrentSong ? { positionSeconds: currentTimeRef.current } : undefined);
  }, [isCurrentSong, playSong, sendPulse, song]);

  const handleShareToFeed = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(`/social?song=${encodeURIComponent(song.id)}`);
  }, [navigate, song.id]);

  const handleKeepThis = useCallback(async () => {
    if (!isInstalled) {
      const deferredPrompt = getDeferredInstallPrompt();
      if (deferredPrompt) {
        try {
          deferredPrompt.prompt();
          const { outcome } = await deferredPrompt.userChoice;
          if (outcome === 'accepted') {
            toast({
              title: 'Installing $ongChainn...',
              description: 'The app will appear on your home screen shortly.',
            });
          }
        } finally {
          clearDeferredInstallPrompt();
        }
      } else {
        toast({
          title: 'To keep songs on your device, add $ongChainn to your home screen.',
        });
      }
      return;
    }
    if (!hasPlayedEnoughToSave) {
      toast({
        title: 'Play this song once to save it.',
      });
      return;
    }
    if (!isOnline) {
      toast({
        title: 'Offline – not saved',
        description: 'Reconnect to save this song for offline playback.',
      });
      return;
    }
    if (isSaved || isSaving) return;
    await cacheSong(song.id, song.audioUrl, {
      title: song.title,
      artist: song.artist,
      duration: song.duration,
    });
  }, [
    isInstalled,
    hasPlayedEnoughToSave,
    isOnline,
    isSaved,
    isSaving,
    cacheSong,
    song.id,
    song.audioUrl,
    song.title,
    song.artist,
    song.duration,
  ]);

  const timeTap = isCurrentSong ? <PlayerTimeTap onTime={onTime} /> : null;

  if (variant === 'compact') {
    return (
      <>
        {timeTap}
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: index * 0.05, ease: [0.4, 0, 0.2, 1] }}
          whileHover={{ scale: 1.01, x: 4 }}
          whileTap={{ scale: 0.97 }}
          className={cn(
            "group flex items-center gap-2 sm:gap-4 p-2 sm:p-3 rounded-xl sm:rounded-2xl transition-all cursor-pointer",
            isCurrentSong
              ? artworkColor
                ? "glass-card border-[hsl(var(--artwork-glow)/0.3)]"
                : "glass-card border-border"
              : "hover:bg-secondary/30"
          )}
          style={artworkGlowStyle}
          onClick={handlePlay}
          role="button"
          tabIndex={0}
          aria-label={`${isCurrentSong && isPlaying ? "Pause" : "Play"} ${song.title} by ${song.artist}`}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
        >
          <div className="relative w-10 h-10 sm:w-14 sm:h-14 rounded-lg sm:rounded-xl bg-secondary flex items-center justify-center flex-shrink-0 overflow-hidden shadow-soft shine-overlay">
            {isCurrentSong ? (
              <SpinningSongArt isPlaying={isPlaying} size="lg" coverImage={song.coverImage} />
            ) : (
              <>
                {song.coverImage && !coverImageFailed ? (
                  <img
                    src={thumb(song.coverImage, 56)}
                    alt={song.title}
                    width={56}
                    height={56}
                    className="w-full h-full object-contain"
                    loading="lazy"
                    decoding="async"
                    onError={(e) => { if (reallyBroken(e)) setCoverImageFailed(true); }}
                  />
                ) : (
                  <div className="w-full h-full gradient-primary opacity-60" />
                )}
                <motion.div
                  initial={{ opacity: 0 }}
                  whileHover={{ opacity: 1 }}
                  className="absolute inset-0 flex items-center justify-center bg-background/50 backdrop-blur-sm"
                >
                  <Play className="w-4 h-4 sm:w-5 sm:h-5 text-foreground ml-0.5" />
                </motion.div>
              </>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              {isCurrentSong && <NowPlayingBars playing={isPlaying} />}
              <p className={cn(
                "font-medium truncate text-sm sm:text-base",
                isCurrentSong ? "text-primary" : "text-foreground"
              )}>
                {song.title}
              </p>
              {isNewSong && <NewBadge />}
              {isTokenGated && (
                <Link
                  to="/marketplace"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex"
                >
                  <OwnershipBadge
                    status={ownershipStatus}
                    offlinePlays={offlinePlaysRemaining}
                    previewSecondsRemaining={previewSecondsRemaining}
                    className="hover:brightness-110"
                  />
                </Link>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); navigate(artistPath(song.artistId)); }}
              className="text-xs sm:text-sm text-muted-foreground truncate hover:text-primary transition-colors text-left"
            >
              <ArtistName name={song.artist} artistId={song.artistId} size={12} />
            </button>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            <span className="hidden xs:flex items-center gap-1 text-[10px] sm:text-xs text-muted-foreground tabular-nums">
              {isSaved && (
                <span className="px-1 py-0.5 rounded-full bg-primary/10 text-primary text-[9px] font-medium">
                  Saved
                </span>
              )}
              <span title={`${exactCount(totalStreams)} streams`}>{compactCount(totalStreams)} streams</span>
              <span title={`${exactCount(totalLikes)} likes`}>{compactCount(totalLikes)} likes</span>
            </span>
            {totalPulses > 0 && (
              <span
                className="text-[10px] sm:text-xs text-primary tabular-nums hidden xs:block"
                title={`${exactCount(totalPulses)} pulses`}
              >
                ❤️‍🔥 {compactCount(totalPulses)}
              </span>
            )}
            {/* On a phone a track row is a name and one menu. Three icons
                beside every title left no room for the title, so songs read
                as "Bin Laden Fre...". Share and the heart are in the menu,
                and they come back beside the row on a wider screen. */}
            <span className="hidden sm:inline-flex">
              <ShareSongButton
                songId={song.id}
                songTitle={song.title}
                artistName={song.artist}
                coverImage={song.coverImage}
              />
            </span>
            <motion.button
              type="button"
              aria-label={liked ? 'Unlike song' : 'Like song'}
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              onClick={handleLike}
              className={cn(
                "hidden p-1.5 sm:p-2 rounded-full transition-all min-h-11 min-w-11 sm:inline-flex items-center justify-center",
                liked ? "text-primary bg-primary/10" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
              )}
            >
              <Heart className={cn("w-3.5 h-3.5 sm:w-4 sm:h-4", liked && "fill-current")} />
            </motion.button>
            <SongMenu song={song} />
          </div>
        </motion.div>
        
        {isCurrentSong && (
          <div className="flex items-center justify-between px-2 sm:px-3 mt-1 gap-2">
            <span className="text-[10px] sm:text-xs text-muted-foreground">
              {isSaved
                ? 'Saved for offline'
                : hasPlayedEnoughToSave
                  ? 'Tap to keep this on your device'
                  : 'Play once to keep this offline'}
            </span>
            <div className="flex items-center gap-2 flex-shrink-0">
              {showOnchainBadge && <OnchainVerifiedBadge coinAddress={coinAddress!} size="sm" />}
              <Button
                variant="outline"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleKeepThis();
                }}
                disabled={isSaved || isSaving}
                className="text-[10px] sm:text-xs px-2 sm:px-3 py-1 h-auto min-h-10"
              >
                {isSaved ? 'Saved' : isSaving ? 'Saving…' : 'Keep this'}
              </Button>
            </div>
          </div>
        )}
        
        {showUnlockModal && (
          <UnlockSongModal
            song={song}
            isOpen={showUnlockModal}
            onClose={() => setShowUnlockModal(false)}
            onUnlock={unlockSong}
            walletAddress={walletAddress}
            onWalletConnected={handleWalletConnected}
          />
        )}
      </>
    );
  }

  if (variant === 'featured') {
    return (
      <>
        {timeTap}
        <motion.div
          whileHover={{ y: -4, scale: 1.02 }}
          whileTap={{ scale: 0.96 }}
          className="group relative overflow-hidden rounded-2xl glass-card cursor-pointer shine-overlay"
          onClick={handlePlay}
          role="button"
          tabIndex={0}
          aria-label={`${isCurrentSong && isPlaying ? "Pause" : "Play"} ${song.title} by ${song.artist}`}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
        >
          {/* Token badge */}
          {isTokenGated && (
            <div className="absolute top-3 left-3 z-20">
              <Link
                to="/marketplace"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex"
              >
                <OwnershipBadge 
                  status={ownershipStatus} 
                  offlinePlays={offlinePlaysRemaining}
                  previewSecondsRemaining={previewSecondsRemaining}
                  size="md"
                  className="hover:brightness-110"
                />
              </Link>
            </div>
          )}
          
          {/* Ambient glow on hover */}
          <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500">
            <div className="absolute inset-0 gradient-glow" />
          </div>

          {/* Cover art */}
          <div className="relative aspect-[4/3] overflow-hidden">
            {isCurrentSong ? (
              <div className="w-full h-full flex items-center justify-center bg-secondary">
                <SpinningSongArt isPlaying={isPlaying} size="xl" coverImage={song.coverImage} />
              </div>
            ) : song.coverImage ? (
              <img
                src={thumb(song.coverImage, 414)}
                alt={song.title}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full bg-secondary flex items-center justify-center">
                <ImageIcon className="w-8 h-8 text-muted-foreground/50" />
              </div>
            )}
            
            {/* Play button overlay */}
            <motion.div
              className="absolute inset-0 flex items-center justify-center bg-background/30 opacity-0 group-hover:opacity-100 transition-opacity"
              initial={false}
            >
              <motion.div
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.95 }}
                className="w-14 h-14 rounded-full gradient-primary flex items-center justify-center shadow-glow-intense"
              >
                {isCurrentSong && isPlaying ? (
                  <Pause className="w-6 h-6 text-primary-foreground" />
                ) : (
                  <Play className="w-6 h-6 text-primary-foreground ml-0.5" />
                )}
              </motion.div>
            </motion.div>
          </div>

        <div className="relative z-10 p-4">
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex-1 min-w-0">
              <h3 className="text-base font-heading font-semibold text-foreground truncate flex items-center gap-2">
                {isCurrentSong && <NowPlayingBars playing={isPlaying} />}
                <span className="truncate">{song.title}</span>
                {isNewSong && <NewBadge />}
              </h3>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); navigate(artistPath(song.artistId)); }}
                className="text-sm text-muted-foreground truncate hover:text-primary transition-colors text-left"
              >
                <ArtistName name={song.artist} artistId={song.artistId} size={12} />
              </button>
              {showOnchainBadge && (
                <div className="mt-1">
                  <OnchainVerifiedBadge coinAddress={coinAddress!} size="sm" />
                </div>
              )}
            </div>
            <ShareSongButton
              songId={song.id}
              songTitle={song.title}
              artistName={song.artist}
              coverImage={song.coverImage}
            />
            <motion.button
              type="button"
              aria-label={liked ? 'Unlike song' : 'Like song'}
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              onClick={handleLike}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl p-2 transition-all flex-shrink-0",
                liked ? "bg-primary/20 text-primary" : "glass text-muted-foreground hover:text-foreground"
              )}
            >
              <Heart className={cn("w-4 h-4", liked && "fill-current")} />
            </motion.button>
            <SongMenu song={song} className="glass flex-shrink-0 rounded-xl" />
          </div>

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="tabular-nums" title={`${exactCount(totalStreams)} streams`}>
              {compactCount(totalStreams)} streams
            </span>
            <span className="w-1 h-1 rounded-full bg-muted-foreground/50" />
            <span className="tabular-nums" title={`${exactCount(totalLikes)} likes`}>
              {compactCount(totalLikes)} likes
            </span>
            {totalPulses > 0 && (
              <>
                <span className="w-1 h-1 rounded-full bg-muted-foreground/50" />
                <span className="tabular-nums text-primary" title={`${exactCount(totalPulses)} pulses`}>
                  ❤️‍🔥 {compactCount(totalPulses)}
                </span>
              </>
            )}
          </div>
        </div>
        </motion.div>
        
        {showUnlockModal && (
          <UnlockSongModal
            song={song}
            isOpen={showUnlockModal}
            onClose={() => setShowUnlockModal(false)}
            onUnlock={unlockSong}
            walletAddress={walletAddress}
            onWalletConnected={handleWalletConnected}
          />
        )}
      </>
    );
  }

  // Default variant
  return (
    <>
    {timeTap}
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: index * 0.05, ease: [0.4, 0, 0.2, 1] }}
      whileHover={{ y: -6 }}
      whileTap={{ scale: 0.97 }}
      className="group relative glass-card rounded-2xl overflow-hidden hover:shadow-float transition-all duration-300 cursor-pointer shine-overlay"
      style={artworkGlowStyle}
      onClick={handlePlay}
      role="button"
      tabIndex={0}
      aria-label={`${isCurrentSong && isPlaying ? "Pause" : "Play"} ${song.title} by ${song.artist}`}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
    >
      <div className="aspect-square bg-secondary relative overflow-hidden">
        {isCurrentSong ? (
          <SpinningSongArt isPlaying={isPlaying} size="xl" className="rounded-none" coverImage={song.coverImage} />
        ) : (
          <>
            {song.coverImage && !coverImageFailed ? (
              <img
                src={thumb(song.coverImage, 192)}
                alt={song.title}
                width={192}
                height={192}
                className="w-full h-full object-contain"
                loading="lazy"
                decoding="async"
                onError={(e) => { if (reallyBroken(e)) setCoverImageFailed(true); }}
              />
            ) : (
              <div className="absolute inset-0 gradient-primary opacity-40" />
            )}
          </>
        )}
        <div className="absolute inset-0 flex items-center justify-center">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            whileHover={{ scale: 1, opacity: 1 }}
            className={cn(
              "w-16 h-16 rounded-full flex items-center justify-center transition-all",
              isCurrentSong && isPlaying
                ? "gradient-primary-artwork shadow-glow-artwork-intense scale-100 opacity-100"
                : "glass opacity-0 group-hover:opacity-100"
            )}
          >
            {isCurrentSong && isPlaying ? (
              <Pause className="w-7 h-7 text-primary-foreground" />
            ) : (
              <Play className="w-7 h-7 text-foreground ml-1" />
            )}
          </motion.div>
        </div>
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between gap-2 mb-1">
          <h3 className={cn(
            "font-heading font-semibold truncate text-base flex items-center gap-2",
            isCurrentSong ? "text-primary" : "text-foreground"
          )}>
            {isCurrentSong && <NowPlayingBars playing={isPlaying} />}
            <span className="truncate">{song.title}</span>
            {isNewSong && <NewBadge />}
          </h3>
          {isTokenGated && (
            <Link
              to="/marketplace"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex"
            >
              <span className="inline-flex items-center rounded-full border border-border bg-primary/10 text-primary text-[10px] px-2 py-0.5 font-medium">
                On-chain
              </span>
            </Link>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); navigate(artistPath(song.artistId)); }}
          className="text-sm text-muted-foreground truncate mb-3 hover:text-primary transition-colors text-left block w-full"
        >
          <ArtistName name={song.artist} artistId={song.artistId} size={12} />
        </button>

        {showOnchainBadge && (
          <div className="mb-3">
            <OnchainVerifiedBadge coinAddress={coinAddress!} size="sm" />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="text-xs text-muted-foreground tabular-nums flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-nowrap">
            {isSaved && (
              <span className="px-1.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-medium">
                Saved
              </span>
            )}
            <span title={`${exactCount(totalStreams)} streams`}>{compactCount(totalStreams)} streams</span>
            <span title={`${exactCount(totalLikes)} likes`}>{compactCount(totalLikes)} likes</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {totalPulses > 0 && (
              <span className="text-xs text-primary tabular-nums mr-1" title={`${exactCount(totalPulses)} pulses`}>
                ❤️‍🔥 {compactCount(totalPulses)}
              </span>
            )}
            <ShareSongButton 
              songId={song.id} 
              songTitle={song.title} 
              artistName={song.artist}
              coverImage={song.coverImage}
            />
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.96 }}
              onClick={handleShareToFeed}
              className="shrink-0 whitespace-nowrap px-2 py-1 rounded-full text-[11px] font-medium text-foreground border border-border bg-primary/5 min-h-10"
            >
              Share to feed
            </motion.button>
            {isCurrentSong && isPlaying && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.96 }}
                onClick={handlePulseClick}
                className="px-2 py-1 rounded-full text-[11px] font-medium text-primary border border-primary/50 bg-primary/10 min-h-10"
              >
                Pulse
              </motion.button>
            )}
            <motion.button
              type="button"
              aria-label={liked ? 'Unlike song' : 'Like song'}
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              onClick={handleLike}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full p-2 transition-all",
                liked ? "text-primary bg-primary/10" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Heart className={cn("w-4 h-4", liked && "fill-current")} />
            </motion.button>
            <SongMenu song={song} />
          </div>
        </div>
      </div>
    </motion.div>
    </>
  );
});

import { PulseInfo } from '@/components/PulseInfo';
import { useCallback, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { Send } from 'lucide-react';
import type { PostComment } from '@/types/social';
import { useCompliance } from '@/hooks/useCompliance';
import { COMMENT_MAX_LENGTH } from '@/components/social/CommentSheet';
import { ArtistName } from '@/components/ArtistName';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Heart, MessageCircle, Share2, Play, Pause, Music,
  UserPlus, Check, Copy, PartyPopper, Sparkles, Flame, UserCheck,
  ListMusic, Headphones, MoreHorizontal, Trash2, Flag, UserMinus, Link2, Pencil,
} from 'lucide-react';
import { ReportDialog } from '@/components/ReportDialog';
import { thumb } from '@/lib/img';
import { InlineEdit, EditedMark } from '@/components/social/InlineEdit';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { SocialPostWithProfile } from '@/types/social';
import { useFeedCatalog } from '@/lib/feedPosts';
import { usePlayer } from '@/context/PlayerContext';
import { useAuth } from '@/context/AuthContext';
import { formatDistanceToNow } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { SongCardMotion, normaliseSongCard } from '@/components/social/SongCardMotion';
import { useShare } from '@/hooks/useShare';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePulseCounts } from '@/hooks/usePopularity';
import { getArtistSlugUrl, getSongSlugUrl, songPath } from '@/lib/slugRoutes';
import { MentionInput, type MentionInputHandle } from '@/components/social/MentionInput';
import { MentionText } from '@/components/social/MentionText';
import { Reactable, ReactionPicker, ReactionChips } from '@/components/social/FeedReactions';
import type { MentionLink, MentionPerson } from '@/lib/mentions';
import type { ReactionSummary } from '@/hooks/useFeedReactions';
import {
  BattleFeedVisual, RoomFeedVisual, TextFeedVisual, battleIdFromPost, battleLine, useFeedBattle, MOSHA_POST_USER_ID,
} from '@/components/social/FeedVisuals';

function formatPulseTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * The conversation under a feed card: the newest comments, and a one line
 * composer that opens where you tapped.
 *
 * Replying used to mean finding the comment icon in the rail, waiting for a
 * sheet, and typing into a box at the far bottom of the screen. One comment in
 * 184 posts says how often anybody bothered.
 */
function FeedCommentStrip({
  count,
  previews,
  onOpenAll,
  onSend,
}: {
  count: number;
  previews: PostComment[];
  onOpenAll: () => void;
  onSend?: (content: string, mentions: MentionPerson[]) => Promise<boolean>;
}) {
  const { isMuted, isSuspended } = useCompliance();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [mentioned, setMentioned] = useState<MentionPerson[]>([]);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<MentionInputHandle>(null);
  const canComment = !!onSend && !isMuted && !isSuspended;

  const send = async () => {
    const content = text.trim();
    if (!content || !onSend || sending) return;
    setSending(true);
    setText('');
    const ok = await onSend(content, mentioned);
    setSending(false);
    if (!ok) {
      setText(content);
      inputRef.current?.focus();
    } else {
      setMentioned([]);
      setOpen(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void send();
  };

  return (
    <div className="mb-2 space-y-1.5" onClick={(e) => e.stopPropagation()}>
      {previews.length > 0 && (
        <button
          type="button"
          onClick={onOpenAll}
          className="block w-full min-h-11 rounded-lg text-left"
          aria-label={`Open all ${count} comments`}
        >
          {previews.map((c) => (
            <span key={c.id} className="block truncate text-xs text-white/85">
              <span className="font-semibold text-white">
                {c.profile?.display_name || c.profile?.profile_name || 'Someone'}
              </span>{' '}
              {c.content}
            </span>
          ))}
          {count > previews.length && (
            <span className="mt-0.5 block text-xs text-white/60">
              View all {count} comments
            </span>
          )}
        </button>
      )}

      {canComment && (open ? (
        <form onSubmit={submit} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <MentionInput
              ref={inputRef}
              autoFocus
              placement="above"
              value={text}
              maxLength={COMMENT_MAX_LENGTH}
              onChange={setText}
              onPick={(person) => setMentioned((prev) => [...prev, person])}
              onEnter={() => void send()}
              onEscape={() => setOpen(false)}
              onBlur={() => {
                if (!text.trim()) setOpen(false);
              }}
              placeholder="Add a comment. Type @ to mention"
              aria-label="Add a comment"
              className="h-11 w-full rounded-full border border-white/20 bg-black/60 px-4 text-sm text-white placeholder:text-white/50 outline-none focus:border-white/50"
            />
          </div>
          <button
            type="submit"
            disabled={!text.trim() || sending}
            aria-label="Send comment"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-11 max-w-full items-center gap-2 rounded-full bg-white/10 px-4 text-sm text-white/80 backdrop-blur-sm hover:bg-white/15"
        >
          <MessageCircle className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {count > 0 ? 'Add a comment' : 'Be the first to comment'}
          </span>
        </button>
      ))}
    </div>
  );
}

interface MusicFeedCardProps {
  post: SocialPostWithProfile;
  /** The newest one or two comments, shown under the caption. */
  previewComments?: PostComment[];
  /** Post a comment from the card itself. Resolves false when it did not send. */
  onQuickComment?: (postId: string, content: string, mentions?: MentionPerson[]) => Promise<boolean>;
  /** Who the caption mentions, so each name links to its person. */
  mentions?: MentionLink[];
  /** Emoji reactions on this post, and a way to add or take one back. */
  reactions?: ReactionSummary;
  onReact?: (postId: string, emoji: string) => void;
  onLike: (postId: string) => void;
  onFollow: (userId: string) => void;
  isFollowing: boolean;
  onComment: () => void;
  /** Own posts only. Optional so existing callers keep working. */
  onDelete?: (postId: string) => void | Promise<unknown>;
  /** Optional so existing callers keep working; without it Edit stays hidden. */
  onEdit?: (postId: string, content: string) => Promise<boolean>;
  /** Take your own name off somebody else's post. */
  onUntagSelf?: (postId: string) => Promise<boolean> | void;
}

export function MusicFeedCard({ post, previewComments, onQuickComment, mentions, reactions, onReact, onLike, onFollow, isFollowing, onComment, onDelete, onEdit, onUntagSelf }: MusicFeedCardProps) {
  const { user } = useAuth();
  const [pickerAt, setPickerAt] = useState<DOMRect | null>(null);
  const closePicker = useCallback(() => setPickerAt(null), []);
  const canReact = !!onReact && !post.id.startsWith('pending-');
  const { currentSong, isPlaying, playSong, pause, play } = usePlayer();
  const navigate = useNavigate();
  const { shareSong, sharePost, copied, getSongShareUrl, getShareUrl, copyToClipboard } = useShare();
  const { data: pulseCounts } = usePulseCounts();
  const [imgErr, setImgErr] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  /* The whole catalogue, uploads included. Looking only at the founding list is
     what drew a grey music note on every post about an uploaded record. */
  const catalog    = useFeedCatalog();
  const song       = post.song_id    ? catalog.songById.get(String(post.song_id)) ?? null : null;
  const artist     = song            ? catalog.artistById.get(String(song.artistId)) ?? null : null;
  const postArtist = post.artist_id  ? catalog.artistById.get(String(post.artist_id)) ?? null : null;
  const artistSong = postArtist      ? ([...(catalog.songsByArtist.get(String(postArtist.id)) ?? [])].sort((a,b)=>(b.plays ?? 0)-(a.plays ?? 0))[0] ?? null) : null;
  const activeSong = song ?? artistSong;

  const isOwnPost          = user?.id === post.user_id;
  /* A caption with a typo used to mean deleting the whole slide. */
  const [editingCaption, setEditingCaption] = useState(false);
  const isTaggedHere       = !!user?.id && (post.tagged ?? []).some((t) => t.user_id === user.id);
  const isThisSongPlaying  = activeSong ? currentSong?.id === activeSong.id && isPlaying : false;
  const isWelcomePost      = post.post_type === 'welcome';
  const isSongLikePost     = post.post_type === 'song_like';
  const isSongPulsePost    = post.post_type === 'song_pulse';
  const isSongCommentPost  = post.post_type === 'song_comment';
  const isArtistFollowPost = post.post_type === 'artist_follow';
  const isPlaylistCreatedPost = post.post_type === 'activity' && post.activity_type === 'playlist_created';
  const isRoomEnteredPost  = post.post_type === 'activity' && post.activity_type === 'room_entered';

  const pulsePositionSeconds = isSongPulsePost && typeof post.metadata?.position_seconds === 'number'
    ? post.metadata.position_seconds
    : null;

  const battleMatch = post.content?.match(/BATTLE_LIVE::([a-zA-Z0-9-]+)::(.*)/);
  /* A battle post is drawn as the battle, not as a line of text with a room id in it. */
  const battleId = !post.media_url && !post.song_id ? battleIdFromPost(post) : null;
  const isBattlePost = !!battleId;
  const { data: feedBattle } = useFeedBattle(battleId);
  const battleInfo = isBattlePost ? battleLine(feedBattle, post.content) : null;
  /* The name people know, never "Anonymous": display name first, and Mo$ha as Mo$ha. */
  const authorName =
    post.user_id === MOSHA_POST_USER_ID
      ? 'Mo$ha'
      : (post.profile as { display_name?: string | null } | undefined)?.display_name || post.profile?.profile_name || 'A listener';
  /** Something the person uploaded, as opposed to artwork we already had. */
  const hasOwnMedia = !!post.media_url;
  const tagged = post.tagged ?? [];
  /* A song card is made in the app out of a track already on SONGCHAINN, so it
     is stored as data and drawn here rather than fetched as a file. */
  const songCard = normaliseSongCard(post.songcard);
  const totalPulses = pulseCounts && song ? (pulseCounts.find(p => p.song_id === song.id)?.pulse_count ?? 0) : 0;
  const coverUrl    = isArtistFollowPost ? (postArtist?.profileImage ?? artistSong?.coverImage) : activeSong?.coverImage;
  /* Words and nothing else: set as a poster over real artwork instead of a grey music note. */
  const isTextOnlyPost =
    !songCard && !post.media_url && !coverUrl && !isBattlePost && !!post.content?.trim()
    && post.post_type !== 'welcome' && post.post_type !== 'artist_follow' && !isPlaylistCreatedPost && !isRoomEnteredPost;

  const handleImgError = (e: SyntheticEvent<HTMLImageElement>) => {
    if ((e.currentTarget as any).dataset.fb === 'true') return;
    (e.currentTarget as any).dataset.fb = 'true';
    e.currentTarget.src = '/placeholder.svg';
    setImgErr(true);
  };

  const handlePlayPause = () => {
    if (!activeSong) return;
    if (currentSong?.id === activeSong.id) {
      if (isPlaying) pause();
      else play();
    } else {
      playSong(activeSong, pulsePositionSeconds !== null ? { startTime: pulsePositionSeconds } : undefined);
    }
  };

  const goToProfile = () => {
    if (post.artist_id) {
      const a = catalog.artistById.get(String(post.artist_id));
      if (a) { navigate(getArtistSlugUrl(a)); return; }
    }
    navigate(`/audience/${post.user_id}`);
  };

  const goToArtist = () => {
    const a = postArtist ?? artist;
    if (a) navigate(getArtistSlugUrl(a));
  };

  const handleShare = () => {
    if (activeSong) shareSong(activeSong.title, activeSong.artist, activeSong.id, activeSong.coverImage);
    else sharePost(post.id, post.content ?? undefined);
  };

  const handleCopyLink = () => {
    const url = activeSong
      ? getSongShareUrl({ id: activeSong.id, title: activeSong.title, artist: activeSong.artist })
      : getShareUrl('post', post.id);
    copyToClipboard(url);
  };

  /** The post itself, whatever song is in it. */
  const handleCopyPostLink = () => {
    copyToClipboard(`${window.location.origin}/post/${post.id}`);
  };

  return (
    <div className="relative w-full h-full bg-black overflow-hidden select-none">

      {/* Full-bleed blurred background */}
      {isWelcomePost ? (
        <div className="absolute inset-0 bg-secondary" />
      ) : coverUrl && !imgErr ? (
        <>
          <img src={thumb(coverUrl, 320) ?? coverUrl} alt="" aria-hidden onError={handleImgError}
            className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60" />
        </>
      ) : (
        <div className="absolute inset-0 bg-secondary" />
      )}
      {/* ONE scrim, not three. The artwork used to be dimmed by a 50% opacity
          blur, then a flat black 55%, then a gradient on top of that, which is
          why every card read as grey mud. This darkens the top and the foot,
          where the text actually sits, and leaves the middle of the picture
          alone. */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/20 to-black/90 pointer-events-none" />

      {/* Tap to play. Hold (or right-click) to react. */}
      <Reactable className="absolute inset-0" onOpen={(rect) => { if (canReact) setPickerAt(rect); }}>
      <div className="absolute inset-0 cursor-pointer" onClick={activeSong ? handlePlayPause : undefined}>
        <div className="absolute inset-0 flex items-center justify-center">

          {/* WELCOME */}
          {isWelcomePost && (
            <motion.div className="text-center px-8" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
              <motion.div animate={{ rotate: [0,10,-10,0] }} transition={{ duration: 0.5, repeat: Infinity, repeatDelay: 2 }}>
                <PartyPopper className="w-24 h-24 text-yellow-400 mx-auto mb-4" />
              </motion.div>
              <h2 className="text-3xl font-bold text-white mb-1">Welcome!</h2>
              <p className="text-white/80">{post.profile?.profile_name || 'Someone new'}</p>
              <p className="text-white/50 text-sm mt-1">just joined $ongChainn</p>
            </motion.div>
          )}

          {/* PLAYLIST CREATED */}
          {isPlaylistCreatedPost && (
            <motion.div className="text-center px-8" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
              <div className="w-24 h-24 rounded-3xl bg-primary/20 flex items-center justify-center mx-auto mb-4">
                <ListMusic className="w-12 h-12 text-primary" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-1">New Playlist</h2>
              <p className="text-white/80">{post.playlist_name || 'A new playlist'}</p>
            </motion.div>
          )}

          {/* ROOM ENTERED */}
          {isRoomEnteredPost && <RoomFeedVisual />}

          {/* BATTLE: both records facing off, live or with its result. */}
          {isBattlePost && battleId && <BattleFeedVisual battleId={battleId} />}

          {/* WORDS ONLY: a poster, not a placeholder. */}
          {isTextOnlyPost && <TextFeedVisual text={post.content!.trim()} seed={post.id.charCodeAt(0) + post.id.charCodeAt(1)} />}

          {/* ARTIST FOLLOW — large artist pfp */}
          {isArtistFollowPost && postArtist && (
            <div className="flex flex-col items-center gap-5">
              <motion.div
                className="relative w-52 h-52 md:w-64 md:h-64 rounded-full overflow-hidden border-4 border-primary/60 shadow-2xl"
                animate={isThisSongPlaying ? { scale: [1, 1.03, 1] } : {}}
                transition={isThisSongPlaying ? { duration: 2, repeat: Infinity } : {}}
              >
                <img src={thumb(postArtist.profileImage, 256) ?? postArtist.profileImage ?? '/placeholder.svg'} alt={postArtist.name}
                  className="w-full h-full object-cover" onError={handleImgError} />
                {/* Pulsing ring */}
                <motion.div className="absolute inset-0 rounded-full border-4 border-border"
                  animate={{ scale: [1, 1.1, 1], opacity: [0.6, 0, 0.6] }}
                  transition={{ duration: 2, repeat: Infinity }} />
              </motion.div>
              <AnimatePresence>
                {artistSong && !isThisSongPlaying && (
                  <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="w-14 h-14 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center">
                    <Play className="w-7 h-7 text-white fill-white ml-1" />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* A PICTURE OR A CLIP the person posted themselves.
              It fills the card, because a photograph shrunk into a corner is
              not the thing they wanted to show. It also wins over the spinning
              disc: their own work comes first. */}
          {hasOwnMedia && (
            <div className="absolute inset-0 flex items-center justify-center bg-black">
              {post.media_kind === 'video' ? (
                <video
                  src={post.media_url!}
                  poster={post.media_poster_url ?? undefined}
                  className="h-full w-full object-contain"
                  controls
                  playsInline
                  preload="metadata"
                />
              ) : (
                <img
                  src={thumb(post.media_url, 720) ?? post.media_url!}
                  alt={post.content ?? 'A post'}
                  className="h-full w-full object-contain"
                  loading="lazy"
                  onError={handleImgError}
                />
              )}
            </div>
          )}

          {/* A SONG CARD somebody made in the app. */}
          {!hasOwnMedia && songCard && (
            <div className="absolute inset-0 flex items-center justify-center px-8 py-16">
              <div className="w-full max-w-[300px]">
                <SongCardMotion card={songCard} large />
              </div>
            </div>
          )}

          {/* SONG — spinning disc artwork */}
          {!hasOwnMedia && !songCard && !isWelcomePost && !isArtistFollowPost && !isPlaylistCreatedPost && !isRoomEnteredPost && !isBattlePost && !isTextOnlyPost && (
            <>
              {coverUrl && !imgErr ? (
                <motion.div
                  className={`rounded-full overflow-hidden shadow-2xl border-4 w-52 h-52 md:w-64 md:h-64 ${
                    isSongLikePost ? 'border-red-500/70' : isSongPulsePost ? 'border-primary/70' : isSongCommentPost ? 'border-sky-400/70' : 'border-white/20'
                  }`}
                  animate={isThisSongPlaying ? { rotate: 360 } : {}}
                  transition={isThisSongPlaying ? { duration: 3, repeat: Infinity, ease: 'linear' } : {}}
                >
                  <img src={thumb(coverUrl, 256) ?? coverUrl} alt={activeSong?.title ?? ''} className="w-full h-full object-cover" onError={handleImgError} />
                </motion.div>
              ) : (
                <div className="w-52 h-52 rounded-full bg-primary/20 flex items-center justify-center">
                  <Music className="w-20 h-20 text-primary/60" />
                </div>
              )}

              {isSongLikePost && (
                <motion.div className="absolute top-[24%] right-[calc(50%-110px)] bg-red-500 rounded-full p-2.5 shadow-lg"
                  animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 1, repeat: Infinity }}>
                  <Heart className="w-6 h-6 text-white fill-white" />
                </motion.div>
              )}
              {isSongPulsePost && (
                <motion.div className="absolute top-[24%] right-[calc(50%-110px)] bg-primary rounded-full p-2.5 shadow-lg"
                  animate={{ scale: [1, 1.2, 1] }} transition={{ duration: 0.8, repeat: Infinity }}>
                  <Sparkles className="w-6 h-6 text-white" />
                </motion.div>
              )}
              {isSongCommentPost && (
                <motion.div className="absolute top-[24%] right-[calc(50%-110px)] bg-sky-500 rounded-full p-2.5 shadow-lg"
                  animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 1, repeat: Infinity }}>
                  <MessageCircle className="w-6 h-6 text-white" />
                </motion.div>
              )}

              {activeSong && (
                <AnimatePresence>
                  {!isThisSongPlaying ? (
                    <motion.div key="play" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}
                      className="absolute bottom-[42%] left-1/2 -translate-x-1/2 pointer-events-none">
                      <div className="w-16 h-16 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center">
                        <Play className="w-8 h-8 text-white fill-white ml-1" />
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div key="pause" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                      className="absolute bottom-[42%] left-1/2 -translate-x-1/2 pointer-events-none">
                      <div className="w-16 h-16 rounded-full bg-white/10 backdrop-blur-md flex items-center justify-center">
                        <Pause className="w-8 h-8 text-white fill-white" />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              )}
            </>
          )}
        </div>
      </div>
      </Reactable>

      {/* Right action bar.
          Six identical 44px circles in a column had no hierarchy at all: the
          thing you do most looked exactly like the overflow menu. Like and
          comment stay full size and keep their counts; share and the menu step
          back; the spinning disc that used to sit at the foot is gone, because
          the now playing pill in the caption already shows that same artwork.
          The bottom anchor matches the caption's so the two stop drifting
          apart on a wide screen. */}
      <div className="absolute right-3 bottom-24 md:bottom-4 flex flex-col items-center gap-4 z-10">
        <div className="relative mb-1">
          <button onClick={goToProfile}>
            <Avatar className="w-11 h-11 border-2 border-white shadow-lg">
              <AvatarImage src={isArtistFollowPost && postArtist ? postArtist.profileImage ?? '' : post.profile?.profile_picture_url ?? ''} />
              <AvatarFallback className="bg-primary text-primary-foreground text-sm">
                {(isArtistFollowPost ? postArtist?.name : post.profile?.profile_name)?.charAt(0) ?? '?'}
              </AvatarFallback>
            </Avatar>
          </button>
          {/* A 44px pip centred on a 44px avatar covered the face it was
              attached to. The badge is small now and the tap target is kept by
              an invisible ring around it rather than by the badge itself. */}
          {!isOwnPost && (
            <button
              onClick={(e) => { e.stopPropagation(); onFollow(post.user_id); }}
              aria-label={isFollowing ? `Following ${post.profile?.profile_name ?? 'them'}` : `Follow ${post.profile?.profile_name ?? 'them'}`}
              className={`absolute -bottom-2 left-1/2 -translate-x-1/2 flex h-6 w-6 items-center justify-center rounded-full text-white shadow-lg ring-2 ring-black/50 transition-colors after:absolute after:-inset-3 after:content-[''] ${isFollowing ? 'bg-white/30' : 'bg-primary'}`}
            >
              {isFollowing ? <Check className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
            </button>
          )}
        </div>

        <button
          className="flex flex-col items-center gap-1"
          aria-label={post.is_liked ? `Unlike, ${post.likes_count || 0} likes` : `Like, ${post.likes_count || 0} likes`}
          aria-pressed={post.is_liked}
          onClick={(e) => { e.stopPropagation(); onLike(post.id); }}
        >
          <motion.div
            key={post.is_liked ? 'liked' : 'unliked'}
            initial={post.is_liked ? { scale: 0.7 } : false}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 15 }}
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${post.is_liked ? 'bg-red-500/30' : 'bg-white/10 backdrop-blur-sm'}`}
          >
            <Heart className={`w-6 h-6 ${post.is_liked ? 'text-red-400 fill-red-400' : 'text-white'}`} />
          </motion.div>
          <span className="text-[11px] text-white/90 font-medium tabular-nums">{post.likes_count || 0}</span>
        </button>

        <button className="flex flex-col items-center gap-1" aria-label={`Comments, ${post.comments_count || 0}`} onClick={(e) => { e.stopPropagation(); onComment(); }}>
          <div className="w-11 h-11 rounded-full bg-white/10 backdrop-blur-sm flex items-center justify-center">
            <MessageCircle className="w-6 h-6 text-white" />
          </div>
          <span className="text-[11px] text-white/90 font-medium">{post.comments_count || 0}</span>
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label="Share" className="flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
              <div className="w-10 h-10 rounded-full bg-white/10 backdrop-blur-sm flex items-center justify-center">
                <Share2 className="w-5 h-5 text-white/90" />
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={handleShare} className="gap-2"><Share2 className="w-4 h-4" />Share</DropdownMenuItem>
            <DropdownMenuItem onClick={handleCopyLink} className="gap-2">
              {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
              Copy link
            </DropdownMenuItem>
            {activeSong && (
              <DropdownMenuItem onClick={() => navigate(songPath(activeSong))} className="gap-2">
                <Music className="w-4 h-4" />View song
              </DropdownMenuItem>
            )}
            {(postArtist ?? artist) && (
              <DropdownMenuItem onClick={goToArtist} className="gap-2">
                <UserCheck className="w-4 h-4" />View artist
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* The post's own menu. The full-screen card had no way to delete,
            report or untag anything; those lived only on the older PostCard,
            which the main feed does not use. Delete stays yours alone; report
            is for everyone else's. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More options"
              className="flex flex-col items-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-10 rounded-full bg-white/10 backdrop-blur-sm flex items-center justify-center">
                <MoreHorizontal className="w-5 h-5 text-white/90" />
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={handleCopyPostLink} className="gap-2">
              {copied ? <Check className="w-4 h-4 text-green-500" /> : <Link2 className="w-4 h-4" />}
              Copy post link
            </DropdownMenuItem>
            {isOwnPost && onEdit && (
              <DropdownMenuItem onClick={() => setEditingCaption(true)} className="gap-2">
                <Pencil className="w-4 h-4" />
                Edit caption
              </DropdownMenuItem>
            )}
            {isOwnPost && onDelete && (
              <DropdownMenuItem onClick={() => setConfirmingDelete(true)} className="gap-2 text-destructive focus:text-destructive">
                <Trash2 className="w-4 h-4" />
                Delete post
              </DropdownMenuItem>
            )}
            {!isOwnPost && isTaggedHere && onUntagSelf && (
              <DropdownMenuItem onClick={() => void onUntagSelf(post.id)} className="gap-2">
                <UserMinus className="w-4 h-4" />
                Take my name off this
              </DropdownMenuItem>
            )}
            {!isOwnPost && (
              <DropdownMenuItem onClick={() => setReporting(true)} className="gap-2">
                <Flag className="w-4 h-4" />
                Report this post
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

      </div>

      {/* Bottom info */}
      {/* The caption sits at the foot of a full bleed slide, and the tab bar is
          fixed over the same pixels, so p-4 alone put the last line of every
          post underneath it. The bar is 56px plus the home indicator; this
          clears both and goes back to normal padding on desktop, where the bar
          does not exist. */}
      <div className="absolute bottom-0 left-0 right-20 p-4 pb-24 md:pb-4 z-10">
        <button onClick={goToProfile} className="flex items-center gap-2 mb-2">
          <span className="font-extrabold text-white text-[17px] tracking-tight truncate max-w-[240px] drop-shadow">
            <ArtistName name={authorName} userId={post.user_id} size={14} />
          </span>
          {isFollowing && <span className="text-[11px] text-white/70 bg-white/10 px-2 py-0.5 rounded-full shrink-0">Following</span>}
        </button>

        {isWelcomePost && (
          <p className="text-white/90 text-sm flex items-center gap-1.5 mb-2">
            <Sparkles className="w-4 h-4 text-yellow-400 shrink-0" />Welcome to the community! Say hello 👋
          </p>
        )}
        {isArtistFollowPost && postArtist && (
          <div className="mb-2">
            <p className="text-white/90 text-sm flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />
              started following <span className="font-semibold ml-1">{postArtist.name}</span>
            </p>
            {artistSong && (
              <button onClick={goToArtist}
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs text-white hover:bg-white/20 transition-colors min-h-10">
                <img src={thumb(postArtist.profileImage, 32) ?? postArtist.profileImage ?? ''} className="w-4 h-4 rounded-full object-cover" alt="" onError={(e)=>{e.currentTarget.style.display='none'}} />
                {postArtist.name} · {postArtist.location}
              </button>
            )}
          </div>
        )}
        {isSongLikePost && song && (
          <p className="text-white/90 text-sm flex items-center gap-1.5 mb-2">
            <Heart className="w-3.5 h-3.5 text-red-400 fill-red-400 shrink-0" />
            likes {artist?.name} - {song.title}
          </p>
        )}
        {isSongPulsePost && song && (
          <p className="text-white/90 text-sm flex items-center gap-1.5 mb-2">
            <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
            just pulsed {song.title}{pulsePositionSeconds !== null ? ` at ${formatPulseTime(pulsePositionSeconds)}` : ''}
          </p>
        )}
        {isPlaylistCreatedPost && (
          <p className="text-white/90 text-sm flex items-center gap-1.5 mb-2">
            <ListMusic className="w-3.5 h-3.5 text-primary shrink-0" />
            just created the {post.playlist_name || 'new'} playlist
          </p>
        )}
        {isRoomEnteredPost && (
          <div className="mb-2">
            <p className="text-white/90 text-sm flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5 text-primary shrink-0" />
              just walked into The Room
            </p>
            <button onClick={(e) => { e.stopPropagation(); navigate('/room'); }}
              className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground shadow-[0_0_20px_hsl(var(--primary)/0.45)] transition-transform active:scale-95">
              <Headphones className="w-3.5 h-3.5" />
              Join the Room
            </button>
          </div>
        )}
        {isBattlePost && battleInfo && (
          <div className="mb-2">
            <p className="text-white text-[15px] font-semibold leading-snug line-clamp-2">{battleInfo.text}</p>
            {(battleInfo.path || (post.metadata as { cta_path?: string } | null)?.cta_path) && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(battleInfo.path ?? String((post.metadata as { cta_path?: string }).cta_path));
                }}
                className={`mt-2 inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-bold transition-transform active:scale-95 ${
                  feedBattle?.status === 'live'
                    ? 'bg-red-500 text-white shadow-[0_0_20px_rgba(239,68,68,0.5)]'
                    : 'bg-amber-400 text-black shadow-[0_0_20px_rgba(251,191,36,0.4)]'
                }`}
              >
                <Flame className="h-4 w-4" /> {battleInfo.cta}
              </button>
            )}
          </div>
        )}
        {isSongCommentPost && song && (
          <div className="mb-2">
            <p className="text-white/90 text-sm flex items-center gap-1.5">
              <MessageCircle className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              commented on &quot;{song.title}&quot; by {artist?.name}
            </p>
            {post.content && (
              <p className="text-white/70 text-sm mt-1 line-clamp-2 italic">&quot;{post.content}&quot;</p>
            )}
          </div>
        )}
        {editingCaption && onEdit ? (
          <div className="mb-2 rounded-xl bg-black/80 p-2">
            <InlineEdit
              value={post.content || ''}
              rows={2}
              placeholder="Your caption"
              onSave={(next) => onEdit(post.id, next)}
              onCancel={() => setEditingCaption(false)}
            />
          </div>
        ) : (
          !isWelcomePost && !isArtistFollowPost && !isSongLikePost && !isSongPulsePost && !isSongCommentPost
            && !isPlaylistCreatedPost && !isRoomEnteredPost && !isBattlePost && !isTextOnlyPost && post.content && (
            <p className="text-white/90 text-sm mb-2 line-clamp-2 break-words">
              <MentionText text={post.content} mentions={mentions} emojiSize={16} />
              {post.edited_at ? <EditedMark at={post.edited_at} className="ml-2 text-white/60" /> : null}
            </p>
          )
        )}

        {canReact && (
          <ReactionChips
            className="mb-2 [&_button]:border-white/20 [&_button]:bg-black/40 [&_button]:text-white"
            counts={reactions?.counts}
            mine={reactions?.mine}
            onToggle={(emoji) => onReact?.(post.id, emoji)}
          />
        )}

        {/* Who is in it. Names, not avatars: a row of tiny faces tells you
            nothing, and the name is what people scan for. */}
        {tagged.length > 0 && (
          <p className="mb-2 text-xs text-white/70">
            with{' '}
            {tagged.slice(0, 3).map((person, i) => (
              <span key={person.user_id}>
                {i > 0 && ', '}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/audience/${person.user_id}`);
                  }}
                  className="font-semibold text-white underline-offset-2 hover:underline"
                >
                  {person.display_name}
                </button>
              </span>
            ))}
            {tagged.length > 3 && ` and ${tagged.length - 3} more`}
          </p>
        )}

        {battleMatch && (
          <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`/wavewarz-africa/room/${battleMatch[1]}`); }}
            className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 min-h-10">
            <Flame className="h-3.5 w-3.5" />
            Live on WaveWarz Africa{battleMatch[2]?.trim() ? `: ${battleMatch[2].trim()}` : ''}
          </button>
        )}

        {activeSong && !isWelcomePost && (
          <div className={`flex items-center gap-2 rounded-full py-1.5 px-3 w-fit backdrop-blur-md ${
            isSongLikePost ? 'bg-red-500/20' : isSongPulsePost ? 'bg-primary/20' : isSongCommentPost ? 'bg-sky-500/20' : 'bg-white/10'
          }`}>
            {isSongLikePost ? <Heart className="w-3.5 h-3.5 text-red-400 fill-red-400 shrink-0" />
              : isSongPulsePost ? <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
              : isSongCommentPost ? <MessageCircle className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              : <Music className="w-3.5 h-3.5 text-white shrink-0" />}
            {totalPulses > 0 && <PulseInfo className="text-[11px] text-white/80 tabular-nums shrink-0">❤️‍🔥 {totalPulses.toLocaleString()}</PulseInfo>}
            <div className="overflow-hidden max-w-[180px]">
              <motion.p
                className="text-xs text-white font-medium whitespace-nowrap"
                animate={isThisSongPlaying ? { x: [0, -120, 0] } : {}}
                transition={isThisSongPlaying ? { duration: 6, repeat: Infinity, ease: 'linear' } : {}}
              >
                {activeSong.title} · {(isArtistFollowPost ? postArtist?.name : artist?.name) ?? activeSong.artist}
              </motion.p>
            </div>
          </div>
        )}

        <p className="text-white/60 text-xs mt-2 mb-2">
          {formatDistanceToNow(new Date(post.created_at), { addSuffix: true })}
        </p>

        {!post.id.startsWith('pending-') && (
          <FeedCommentStrip
            count={post.comments_count || 0}
            previews={previewComments ?? []}
            onOpenAll={onComment}
            onSend={onQuickComment ? (content, picked) => onQuickComment(post.id, content, picked) : undefined}
          />
        )}
      </div>

      <ReactionPicker
        anchor={pickerAt}
        mine={reactions?.mine}
        onPick={(emoji) => {
          onReact?.(post.id, emoji);
          setPickerAt(null);
        }}
        onClose={closePicker}
      />

      {reporting && (
        <ReportDialog
          targetType="post"
          targetId={post.id}
          targetUser={post.user_id}
          onClose={() => setReporting(false)}
        />
      )}

      <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>
              It goes for good, along with its likes and comments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void onDelete?.(post.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

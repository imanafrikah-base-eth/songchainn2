import { useParams, Link, Navigate, useNavigate } from 'react-router-dom';
import { artistPath } from '@/lib/slugRoutes';
import { ClaimArtistPage } from '@/components/ClaimArtistPage';
import { motion } from 'framer-motion';
import { ArrowLeft, MapPin, Music, UserPlus, UserCheck, Heart, Share2, Copy, Check, CheckCircle2, Camera, Edit3, Save, X as XIcon, Loader2, Users, PlayCircle, Search, KeyRound, Mic2, MessageSquare } from 'lucide-react';
import { ARTISTS, getRelatedArtists, songInArtistCatalog, type Artist } from '@/data/musicData';
import { useLiveCatalog } from '@/hooks/useLiveCatalog';
import { getWorldByArtistId } from '@/worlds/registry';
import { ArtistCoinPanel } from '@/components/ArtistCoinPanel';
import { WORLDS_ENABLED } from '@/lib/features';
import { usePublishedCatalog } from '@/hooks/usePublishedCatalog';
import { SongCard } from '@/components/SongCard';
import { ArtistCard } from '@/components/ArtistCard';
import { Navigation } from '@/components/Navigation';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { ArtistLinks } from '@/components/ArtistLinks';
import { AudioPlayer } from '@/components/AudioPlayer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { useAudienceInteractions } from '@/hooks/useAudienceInteractions';
import { useAuth } from '@/context/AuthContext';
import { useSongPopularity, useArtistFollowerCounts } from '@/hooks/usePopularity';
import { useShare } from '@/hooks/useShare';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { PUBLIC_PROFILE_COLUMNS } from '@/lib/publicProfileColumns';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import { useSocial } from '@/hooks/useSocial';
import { PostComposer } from '@/components/social/PostComposer';
import { PostCard } from '@/components/social/PostCard';
import { BlockButton } from '@/components/social/BlockButton';
import { ArtistDmGateDialog } from '@/components/social/ArtistDmGateDialog';
import { useArtistDmGate, isCoinRequiredError, type ArtistDmAccess } from '@/hooks/useArtistDmAccess';
import { openConversationWith, friendlyDmError } from '@/hooks/useDirectMessages';
import { ArtistGallery } from '@/components/gallery/ArtistGallery';
import { ArtistStats } from '@/components/ArtistStats';
import { useArtistGallery } from '@/hooks/useArtistMedia';
import type { SocialPostWithProfile } from '@/types/social';
import { formatPresenceLabel, useUserPresence } from '@/hooks/useUserPresence';
import { useArtistCoinHolding, HOLDER_PERK_USD } from '@/hooks/useArtistCoinHolding';
import { GetKeyModal } from '@/worlds/components/GetKeyModal';
import { WORLDS } from '@/worlds/registry';
import { isNativeApp } from '@/lib/native';
import { reallyBroken, thumb } from '@/lib/img';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { PhotoCropDialog, preparePhoto } from '@/components/PhotoCropDialog';

/** The band across the top of the page is about three times as wide as it is tall. */
const COVER_ASPECT = 3;
/** Nothing shows a profile picture larger than this, or a cover wider than this. */
const PFP_EDGE = 1024;
const COVER_EDGE = 2048;

const NEW_ARTIST_WINDOW_MS = 1000 * 60 * 60 * 24 * 3;
function isArtistNew(addedAt?: string) {
  if (!addedAt) return false;
  const ts = new Date(addedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < NEW_ARTIST_WINDOW_MS;
}

export default function ArtistDetail({ artistIdOverride }: { artistIdOverride?: string } = {}) {
  const params = useParams<{ id: string }>();
  // Shown at /artist-name by SlugResolver, or at the old /artist/:id.
  const id = artistIdOverride ?? params.id;
  const navigate = useNavigate();
  const { user, isArtist, artistId } = useAuth();
  const { isArtistLiked, toggleLikeArtist } = useAudienceInteractions();
  const { data: popularityData } = useSongPopularity();
  const { data: followerCounts } = useArtistFollowerCounts();
  const { copyToClipboard, getShareUrl, shareToX, nativeShare, copied } = useShare();
  const queryClient = useQueryClient();
  const {
    createPost,
    deletePost,
    toggleLikePost,
    followUser,
    isFollowing: isFollowingUser,
    getPostComments,
    addComment,
    untagSelf,
    editPost,
    editComment,
  } = useSocial();
  
  const { isLoading: isCatalogLoading } = usePublishedCatalog();
  // The live catalogue, so an artist on a break is not here, founding or not.
  const catalog = useLiveCatalog();
  const catalogArtist = id ? catalog.artistById.get(id) : undefined;
  // Their own records plus any collaboration they are on ("A & B" sits with both).
  const artistSongs = catalog.allSongs.filter(s => songInArtistCatalog(s, id));
  const isFollowingArtist = id ? isArtistLiked(id) : false;

  // An artist on a break gets a quiet page, not their audience profile.
  const { data: pausedArtist } = useQuery({
    queryKey: ['paused-artist', id],
    enabled: !!id && !catalogArtist,
    staleTime: 60_000,
    queryFn: async (): Promise<{ until: string | null } | null> => {
      const { data } = await supabase
        .from('paused_artists' as never)
        .select('artist_id, resume_at')
        .eq('artist_id', id ?? '')
        .maybeSingle();
      const row = data as { resume_at: string | null } | null;
      return row ? { until: row.resume_at } : null;
    },
  });

  const { data: artistAccount, isLoading: isArtistAccountLoading } = useQuery({
    queryKey: ['artist-account', id],
    queryFn: async () => {
      if (!id) return null;
      try {
        const { data, error } = await (supabase as any)
          .from('artist_accounts')
          .select('user_id, profile_theme, is_verified')
          .eq('artist_id', id)
          .maybeSingle();
        if (error) return null;
        return (data as { user_id: string; profile_theme?: string | null; is_verified?: boolean | null } | null) ?? null;
      } catch {
        return null;
      }
    },
    enabled: !!id,
    staleTime: 1000 * 10,
    retry: 1,
  });

  const shouldAutoCreateArtistAccount = !!id && !!user && isArtist && artistId === id;

  useEffect(() => {
    if (!shouldAutoCreateArtistAccount) return;
    // Wait for the read. Firing while it is still in flight means every artist
    // opening their own page attempts a write that is already unnecessary, and
    // artist_accounts has no insert policy for the artist by design, so it just
    // returns 403 twice and logs an error on a page that is working fine.
    if (isArtistAccountLoading) return;
    if (artistAccount?.user_id) return;

    let cancelled = false;

    const upsertArtistAccount = async () => {
      const { error } = await (supabase as any)
        .from('artist_accounts')
        .upsert(
          {
            artist_id: id,
            user_id: user.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'artist_id' }
        );

      if (cancelled) return;
      if (error) return;

      queryClient.invalidateQueries({ queryKey: ['artist-account', id] });
    };

    upsertArtistAccount();

    return () => {
      cancelled = true;
    };
  }, [artistAccount?.user_id, id, isArtistAccountLoading, queryClient, shouldAutoCreateArtistAccount, user?.id]);

  const ownerUserId = useMemo(() => {
    if (artistAccount?.user_id) return artistAccount.user_id;
    if (shouldAutoCreateArtistAccount && user) return user.id;
    return null;
  }, [artistAccount?.user_id, shouldAutoCreateArtistAccount, user]);
  const { isOnline: isArtistOnline, lastSeenAt: artistLastSeenAt } = useUserPresence(ownerUserId, { includeLastSeen: true });
  const artistPresenceLabel = formatPresenceLabel(isArtistOnline, artistLastSeenAt);
  // Seeing when the artist is online is a holder's perk: fifty cents of
  // their coin, read from the wallet on the account. The artist always sees
  // their own.
  const holding = useArtistCoinHolding(id);
  const [keyOpen, setKeyOpen] = useState(false);

  const { data: artistProfile } = useQuery({
    queryKey: ['artist-public-profile', ownerUserId],
    queryFn: async () => {
      const userId = ownerUserId;
      if (!userId) return null;
      try {
        // Try user_id column first (standard auth profiles)
        const { data: byUserId } = await supabase
          .from('audience_profiles')
          .select(PUBLIC_PROFILE_COLUMNS)
          .eq('user_id', userId)
          .maybeSingle();
        if (byUserId) return (byUserId as any);
        // Fall back to id column (legacy profiles where id = user_id)
        const { data: byId } = await supabase
          .from('audience_profiles')
          .select(PUBLIC_PROFILE_COLUMNS)
          .eq('id', userId)
          .maybeSingle();
        return (byId as any) ?? null;
      } catch {
        return null;
      }
    },
    enabled: !!ownerUserId,
    staleTime: 1000 * 10,
    retry: 1,
  });

  // An artist account with nothing released is an audience profile until the
  // first record is live (the founder's rule, 19 Sep 2026). This used to dress
  // the empty page with the person's profile, then swap the address for their
  // name, and the resolver had never heard the name: five people who signed up
  // as artists and had not dropped a song were a 404 from the Community page.
  // The redirect lives below, once the account read is in.
  const artist: Artist | undefined = catalogArtist;

  const displayName = (artistProfile as any)?.profile_name || artist?.name;

  // The catalog number is for the backend. Reached by /artist/11, the page
  // swaps the address for the artist's name the moment it knows the name.
  useEffect(() => {
    if (artistIdOverride || !id || !artist) return;
    const named = artistPath(id, artist.name);
    if (!named.startsWith('/artist/') && named !== '/artists') navigate(named, { replace: true });
  }, [artistIdOverride, id, artist, navigate]);
  const displayBio = (artistProfile as any)?.bio || artist?.bio;
  // The picture the artist last put up wins over the one the catalog shipped
  // with. Uploads write avatar_url, so the catalog photo must come after it or
  // a new picture vanishes on the next reload. api/artist-og reads the same order.
  const displayProfileImage =
    (artistProfile as any)?.profile_picture_url ||
    (artistProfile as any)?.avatar_url ||
    artist?.profileImage ||
    null;
  const displayCoverPhoto = (artistProfile as any)?.cover_photo_url || null;
  const isOwner = !!user && !!ownerUserId && user.id === ownerUserId;

  /**
   * Tell Mo$ha the artist is standing on their own musician page. The welcome
   * for a first record waits for exactly this moment: it is the page where
   * "you are a musician here now" is true on screen, not a line that lands on
   * top of whatever they happened to be doing. A flag as well as the event,
   * because Mo$ha can mount after this page already has.
   */
  useEffect(() => {
    if (!isOwner) return;
    const w = window as Window & { __songchainnOwnProfile?: boolean };
    w.__songchainnOwnProfile = true;
    window.dispatchEvent(new CustomEvent('mosha:own-profile', { detail: true }));
    return () => {
      w.__songchainnOwnProfile = false;
      window.dispatchEvent(new CustomEvent('mosha:own-profile', { detail: false }));
    };
  }, [isOwner]);

  /**
   * Messaging the musician. A fan needs to hold the artist's coin; the
   * artist-dm-gate function reads it and the DM RPCs enforce it. Signed out,
   * the button is a way in to sign in.
   */
  const dmGate = useArtistDmGate(isOwner ? null : ownerUserId);
  const checkDmAccess = dmGate.check;
  const [dmGateOpen, setDmGateOpen] = useState(false);
  const [dmOpening, setDmOpening] = useState(false);
  const handleMessageArtist = useCallback(async (force = false) => {
    if (!user) {
      navigate('/?auth=signin');
      return;
    }
    if (!ownerUserId || isOwner) return;
    setDmOpening(true);
    try {
      let access: ArtistDmAccess = await checkDmAccess(force);
      let opened = access.allowed ? await openConversationWith(ownerUserId) : null;
      // A remembered yes can outlive the server's 15 minute window. Ask again once.
      if (opened && !opened.id && isCoinRequiredError(opened.error) && !force) {
        access = await checkDmAccess(true);
        opened = access.allowed ? await openConversationWith(ownerUserId) : null;
      }
      if (opened?.id) {
        setDmGateOpen(false);
        navigate(`/inbox?c=${opened.id}`);
        return;
      }
      if (!opened || isCoinRequiredError(opened.error)) {
        setDmGateOpen(true);
        return;
      }
      toast.error('Could not open the conversation', { description: friendlyDmError(opened.error) });
    } finally {
      setDmOpening(false);
    }
  }, [user, ownerUserId, isOwner, checkDmAccess, navigate]);

  const isVerified = artistAccount?.is_verified ?? false;
  const profileTheme = (artistAccount?.profile_theme || 'default').toLowerCase();
  const isNewArtist = isArtistNew(artist?.addedAt);

  const [profileImageFailed, setProfileImageFailed] = useState(false);
  const handleImageError = (event: SyntheticEvent<HTMLImageElement>) => {
    const target = event.currentTarget;
    if (target.dataset.fallbackApplied === 'true') return;
    target.dataset.fallbackApplied = 'true';
    target.src = '/placeholder.svg';
  };

  const [isUploadingProfilePicture, setIsUploadingProfilePicture] = useState(false);
  const [isUploadingCoverPhoto, setIsUploadingCoverPhoto] = useState(false);
  const profilePictureObjectUrlRef = useRef<string | null>(null);
  const coverPhotoObjectUrlRef = useRef<string | null>(null);
  const profilePictureInputRef = useRef<HTMLInputElement | null>(null);
  const coverPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  /** A photo waiting to be framed. The framed version is what gets sent. */
  const [croppingPfp, setCroppingPfp] = useState<File | null>(null);
  const [croppingCover, setCroppingCover] = useState<File | null>(null);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');

  const uploadProfilePicture = useCallback(async (file: File) => {
    if (!ownerUserId) return;
    if (!isSupabaseConfigured) {
      toast.error('Image uploads are not configured yet.');
      return;
    }

    setIsUploadingProfilePicture(true);
    try {
      const extensionFromName = file.name.includes('.') ? file.name.split('.').pop() || '' : '';
      const extensionFromType = file.type.includes('/') ? file.type.split('/').pop() || '' : '';
      const extension = (extensionFromName || extensionFromType || 'jpg').toLowerCase();
      const fileName = `avatar_url-${ownerUserId}-${Date.now()}.${extension}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from('avaters')
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError || !uploadData?.path) {
        throw new Error('Failed to upload image to storage');
      }

      const { data: publicUrlData } = supabase.storage.from('avaters').getPublicUrl(uploadData.path);
      const imageUrl = publicUrlData.publicUrl;

      const { error: updateError } = await supabase
        .from('audience_profiles')
        .update({ avatar_url: imageUrl } as any)
        .eq('user_id', ownerUserId);
      if (updateError) throw updateError;

      queryClient.setQueryData(['artist-public-profile', ownerUserId], (prev: any) => {
        if (!prev) return prev;
        return { ...prev, profile_picture_url: imageUrl };
      });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profile', ownerUserId] });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profiles'] });
      toast.success('Profile picture updated');
    } catch (err: any) {
      toast.error('Could not update your profile picture', { description: 'Try a smaller image, or try again in a moment.' });
    } finally {
      setIsUploadingProfilePicture(false);
    }
  }, [ownerUserId, queryClient]);

  const uploadCoverPhoto = useCallback(async (file: File) => {
    if (!ownerUserId) return;
    if (!isSupabaseConfigured) {
      toast.error('Image uploads are not configured yet.');
      return;
    }

    setIsUploadingCoverPhoto(true);
    try {
      const extensionFromName = file.name.includes('.') ? file.name.split('.').pop() || '' : '';
      const extensionFromType = file.type.includes('/') ? file.type.split('/').pop() || '' : '';
      const extension = (extensionFromName || extensionFromType || 'jpg').toLowerCase();
      // Inside the owner's folder: the covers bucket only lets a person write
      // under their own id (or an admin anywhere) since 18 Sep 2026. Before that
      // any signed-in listener could overwrite any artist's cover by its path.
      const fileName = `${ownerUserId}/cover-${Date.now()}.${extension}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from('covers')
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError || !uploadData?.path) {
        throw new Error('Failed to upload image to storage');
      }

      const { data: publicUrlData } = supabase.storage.from('covers').getPublicUrl(uploadData.path);
      const imageUrl = publicUrlData.publicUrl;

      const { error: updateError } = await supabase
        .from('audience_profiles')
        .update({ cover_photo_url: imageUrl } as any)
        .eq('user_id', ownerUserId);
      if (updateError) throw updateError;

      queryClient.setQueryData(['artist-public-profile', ownerUserId], (prev: any) => {
        if (!prev) return prev;
        return { ...prev, cover_photo_url: imageUrl };
      });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profile', ownerUserId] });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profiles'] });
      toast.success('Cover photo updated');
    } catch (err: any) {
      toast.error('Could not update your cover photo', { description: 'Try a smaller image, or try again in a moment.' });
    } finally {
      setIsUploadingCoverPhoto(false);
    }
  }, [ownerUserId, queryClient]);

  useEffect(() => {
    return () => {
      if (profilePictureObjectUrlRef.current) {
        URL.revokeObjectURL(profilePictureObjectUrlRef.current);
        profilePictureObjectUrlRef.current = null;
      }
      if (coverPhotoObjectUrlRef.current) {
        URL.revokeObjectURL(coverPhotoObjectUrlRef.current);
        coverPhotoObjectUrlRef.current = null;
      }
    };
  }, []);

  /** Show the framed photo straight away, then send that exact file. */
  const applyProfilePicture = useCallback(async (file: File) => {
    const userId = ownerUserId;
    if (!userId) return;
    if (profilePictureObjectUrlRef.current) {
      URL.revokeObjectURL(profilePictureObjectUrlRef.current);
      profilePictureObjectUrlRef.current = null;
    }
    profilePictureObjectUrlRef.current = URL.createObjectURL(file);
    queryClient.setQueryData(['artist-public-profile', userId], (prev: any) => {
      if (!prev) return prev;
      return { ...prev, profile_picture_url: profilePictureObjectUrlRef.current };
    });
    await uploadProfilePicture(file);
  }, [ownerUserId, queryClient, uploadProfilePicture]);

  // No size limit to fall foul of: a photo off a phone is made small here
  // before it is sent. One that is not already square opens the framer, and
  // the version the artist frames is the version that goes live.
  const handleProfilePictureChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isOwner || !ownerUserId) return;
    if (!file.type.startsWith('image/')) {
      toast.error('That is not an image', { description: 'Pick a JPG, PNG or WebP.' });
      return;
    }
    const prepared = await preparePhoto(file, 1, PFP_EDGE);
    if (prepared.needsCrop) setCroppingPfp(file);
    else await applyProfilePicture(prepared.file);
  }, [isOwner, ownerUserId, applyProfilePicture]);

  const applyCoverPhoto = useCallback(async (file: File) => {
    const userId = ownerUserId;
    if (!userId) return;
    if (coverPhotoObjectUrlRef.current) {
      URL.revokeObjectURL(coverPhotoObjectUrlRef.current);
      coverPhotoObjectUrlRef.current = null;
    }
    coverPhotoObjectUrlRef.current = URL.createObjectURL(file);
    queryClient.setQueryData(['artist-public-profile', userId], (prev: any) => {
      if (!prev) return prev;
      return { ...prev, cover_photo_url: coverPhotoObjectUrlRef.current };
    });
    await uploadCoverPhoto(file);
  }, [ownerUserId, queryClient, uploadCoverPhoto]);

  // The band across the top is wide, and almost no photo is. Framing it here
  // is the difference between choosing what it shows and letting the browser
  // crop the middle out of it.
  const handleCoverPhotoChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isOwner || !ownerUserId) return;
    if (!file.type.startsWith('image/')) {
      toast.error('That is not an image', { description: 'Pick a JPG, PNG or WebP.' });
      return;
    }
    const prepared = await preparePhoto(file, COVER_ASPECT, COVER_EDGE);
    if (prepared.needsCrop) setCroppingCover(file);
    else await applyCoverPhoto(prepared.file);
  }, [isOwner, ownerUserId, applyCoverPhoto]);

  useEffect(() => {
    if (!isOwner) return;
    if (isEditingProfile) return;
    setProfileNameDraft(((artistProfile as any)?.profile_name || artist?.name || '').toString());
    setBioDraft(((artistProfile as any)?.bio || artist?.bio || '').toString());
  }, [artist?.bio, artist?.name, artistProfile, isEditingProfile, isOwner]);

  const saveProfile = useCallback(async () => {
    if (!isOwner) return;
    if (!ownerUserId) return;
    const nextName = profileNameDraft.trim();
    if (!nextName) {
      toast.error('Give the page a name first');
      return;
    }

    setIsSavingProfile(true);
    try {
      const { data: saved, error } = await supabase
        .from('audience_profiles')
        .update({
          profile_name: nextName,
          bio: bioDraft.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', ownerUserId)
        .select('id');
      if (error) throw error;
      if (!saved?.length) throw new Error('No profile row was updated');

      queryClient.setQueryData(['artist-public-profile', ownerUserId], (prev: any) => {
        if (!prev) return prev;
        return { ...prev, profile_name: nextName, bio: bioDraft.trim() || null };
      });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profile', ownerUserId] });
      queryClient.invalidateQueries({ queryKey: ['artist-public-profiles'] });
      setIsEditingProfile(false);
      toast.success('Artist page updated');
    } catch (err: any) {
      toast.error('Could not save your artist page', { description: 'Nothing was lost. Try again in a moment.' });
    } finally {
      setIsSavingProfile(false);
    }
  }, [bioDraft, isOwner, ownerUserId, profileNameDraft, queryClient]);

  const updateProfileTheme = useCallback(async (nextTheme: string) => {
    if (!id) return;
    if (!isOwner) return;
    const { error } = await (supabase as any)
      .from('artist_accounts')
      .update({ profile_theme: nextTheme })
      .eq('artist_id', id);
    if (error) {
      toast.error('Could not save that theme', { description: 'Your page is unchanged. Try again in a moment.' });
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['artist-account', id] });
    toast.success('Theme updated');
  }, [id, isOwner, queryClient]);

  const handleToggleFollow = async () => {
    if (!id) return;
    await toggleLikeArtist(id);
  };

  const timelineUserId = ownerUserId;

  const { data: timelinePosts = [], isLoading: isTimelineLoading } = useQuery({
    queryKey: ['artist-timeline-posts', timelineUserId, user?.id],
    queryFn: async (): Promise<SocialPostWithProfile[]> => {
      if (!timelineUserId) return [];

      const { data: postsData } = await supabase
        .from('social_posts')
        .select('*')
        .eq('user_id', timelineUserId)
        .order('created_at', { ascending: false })
        .limit(20);

      const rows = (postsData as any[]) || [];
      if (rows.length === 0) return [];

      const postIds = rows.map((p) => p.id);

      const [profileRes, likesRes, commentsRes, userLikesRes] = await Promise.all([
        supabase
          .from('audience_profiles')
          .select(PUBLIC_PROFILE_COLUMNS)
          .eq('id', timelineUserId)
          .maybeSingle(),
        supabase
          .from('post_likes')
          .select('post_id')
          .in('post_id', postIds),
        supabase
          .from('post_comments')
          .select('post_id')
          .in('post_id', postIds),
        user
          ? supabase
              .from('post_likes')
              .select('post_id')
              .eq('user_id', user.id)
              .in('post_id', postIds)
          : Promise.resolve({ data: [] } as any),
      ]);

      const likesCount = new Map<string, number>();
      likesRes.data?.forEach((l) => {
        likesCount.set(l.post_id, (likesCount.get(l.post_id) || 0) + 1);
      });

      const commentsCount = new Map<string, number>();
      commentsRes.data?.forEach((c) => {
        commentsCount.set(c.post_id, (commentsCount.get(c.post_id) || 0) + 1);
      });

      const userLikedPosts = new Set<string>((userLikesRes.data || []).map((l: any) => l.post_id));

      return rows.map((post) => ({
        artist_id: id ?? null,
        artist_is_verified: isVerified,
        id: post.id,
        user_id: post.user_id,
        content: post.content,
        song_id: post.song_id,
        playlist_id: post.playlist_id,
        image_url: (post as any).image_url ?? null,
        image_path: (post as any).image_path ?? null,
        post_type: post.post_type as SocialPostWithProfile['post_type'],
        created_at: post.created_at,
        updated_at: post.updated_at,
        profile: (profileRes.data as any) || undefined,
        likes_count: likesCount.get(post.id) || 0,
        comments_count: commentsCount.get(post.id) || 0,
        is_liked: userLikedPosts.has(post.id),
      }));
    },
    enabled: !!timelineUserId,
    staleTime: 1000 * 10,
  });

  useEffect(() => {
    if (!timelineUserId) return;
    const channel = supabase
      .channel(`artist-timeline-${timelineUserId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'social_posts', filter: `user_id=eq.${timelineUserId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['artist-timeline-posts', timelineUserId] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient, timelineUserId]);

  const artistStats = useMemo(() => {
    let totalPlays = 0;
    let totalLikes = 0;

    artistSongs.forEach(song => {
      const songData = popularityData?.find(p => p.song_id === song.id);
      totalPlays += songData?.play_count ?? song.plays ?? 0;
      totalLikes += songData?.like_count ?? song.likes ?? 0;
    });

    // A fresh load of N3M3SIS showed "-453 Streams / -8 Likes" for one paint
    // on 18 Sep 2026 before settling on the real 1,600 / 15. A count of
    // things that happened is never below zero, whatever the intermediate
    // data says, so the floor is zero.
    return { totalPlays: Math.max(0, totalPlays), totalLikes: Math.max(0, totalLikes) };
  }, [artistSongs, popularityData]);
  const artistFollowers = useMemo(
    () => followerCounts?.find((entry) => entry.artist_id === id)?.follower_count || 0,
    [followerCounts, id],
  );

  const relatedArtists = useMemo(() => {
    if (!id) return [];
    return getRelatedArtists(id, catalog.artists, catalog.songs, 6);
  }, [id, catalog]);

  if (!artist) {
    if (pausedArtist) {
      const restingName = ARTISTS.find((a) => a.id === id)?.name ?? (artistProfile as { display_name?: string | null } | null | undefined)?.display_name ?? 'This artist';
      return (
        <div className="min-h-screen bg-background">
          <Navigation />
          <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 lg:pl-28 pt-16 text-center">
            <p className="text-lg font-semibold text-foreground">{restingName} is taking a break.</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {pausedArtist.until
                ? `Their music is back on ${new Date(pausedArtist.until).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`
                : 'Their music will be back when they are.'}
            </p>
          </main>
        </div>
      );
    }
    // Signed up as an artist, nothing live yet: their audience profile is
    // their page, wherever the link came from. Only once the published
    // catalogue is in: before that every uploaded artist looks song-less for a
    // moment, and T-RAW with two records live was sent to his audience page.
    if (!isCatalogLoading && !isArtistAccountLoading && artistAccount?.user_id) {
      return <Navigate to={`/audience/${artistAccount.user_id}`} replace />;
    }
    // Still loading — show skeleton while artist account/profile resolves
    if (isCatalogLoading || isArtistAccountLoading || (artistAccount?.user_id && artistProfile === undefined)) {
      return (
        <div className="min-h-screen bg-background">
          <Navigation />
          <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 lg:pl-28 pt-4 sm:pt-6">
            <div className="mb-6">
              <Skeleton className="h-4 w-32" />
            </div>
            <div className="relative h-48 md:h-64 rounded-3xl overflow-hidden mb-8">
              <Skeleton className="w-full h-full" />
            </div>
            <div className="flex flex-col md:flex-row gap-8">
              <Skeleton className="w-48 h-48 rounded-2xl shrink-0" />
              <div className="flex-1 space-y-4">
                <Skeleton className="h-10 w-64" />
                <Skeleton className="h-4 w-48" />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
                </div>
              </div>
            </div>
          </main>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center max-w-md"
        >
          <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-primary/10 flex items-center justify-center">
            <Music className="w-10 h-10 text-primary" />
          </div>
          <h1 className="text-2xl font-heading font-bold text-foreground mb-3">Artist Not Found</h1>
          <p className="text-muted-foreground mb-6">
            We couldn&apos;t find this artist. They may have been removed or the link might be incorrect.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button asChild>
              <Link to="/artists">Browse Artists</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/">Go Home</Link>
            </Button>
          </div>
        </motion.div>
      </div>
    );
  }

  const handleShare = () => nativeShare({
    title: `${artist.name} on $ongChainn`,
    text: `Check out ${artist.name} on $ongChainn!`,
    url: getShareUrl('artist', artist.id),
  });
  const handleCopyLink = () => copyToClipboard(getShareUrl('artist', artist.id));
  const handleShareToX = () => shareToX(`Check out ${artist.name} on $ongChainn!`, getShareUrl('artist', artist.id));

  return (
    <div
      className={
        profileTheme === 'gold'
          ? 'min-h-screen bg-gradient-to-b from-yellow-500/10 via-background to-background'
          : profileTheme === 'neon'
            ? 'min-h-screen bg-gradient-to-b from-fuchsia-500/10 via-background to-background'
            : profileTheme === 'midnight'
              ? 'min-h-screen bg-gradient-to-b from-slate-800/20 via-background to-background'
              : 'min-h-screen bg-background'
      }
    >
      <Navigation />

      <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 lg:pl-28 pt-4 sm:pt-6">
        {/* Back Button */}
        <Link 
          to="/artists" 
          className="mb-6 inline-flex min-h-11 items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm">Back to Artists</span>
        </Link>

        {/* Artist Header */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-10"
        >
          <PhotoCropDialog
            file={croppingPfp}
            aspect={1}
            outputWidth={PFP_EDGE}
            title="Frame your picture"
            description="Drag it until your face is where you want it. This is exactly what everyone will see."
            onCancel={() => setCroppingPfp(null)}
            onDone={(f) => { setCroppingPfp(null); void applyProfilePicture(f); }}
          />
          <PhotoCropDialog
            file={croppingCover}
            aspect={COVER_ASPECT}
            outputWidth={COVER_EDGE}
            title="Frame your cover photo"
            description="The top of your page is wide. Drag the photo until the part you want is in the band."
            onCancel={() => setCroppingCover(null)}
            onDone={(f) => { setCroppingCover(null); void applyCoverPhoto(f); }}
          />
          <div className="relative h-48 md:h-64 rounded-3xl overflow-hidden mb-8 bg-secondary">
            <input
              ref={coverPhotoInputRef}
              type="file"
              accept="image/*"
              onChange={handleCoverPhotoChange}
              disabled={isUploadingCoverPhoto}
              className="hidden"
            />
            {displayCoverPhoto && (
              <img
                src={thumb(displayCoverPhoto, 828)}
                alt="Cover"
                decoding="async"
                className="w-full h-full object-cover"
                onError={(e) => { if (reallyBroken(e)) handleImageError(e); }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-background/90 via-background/40 to-transparent" />
            {isOwner && (
              <div className="absolute top-3 right-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  disabled={isUploadingCoverPhoto}
                  onClick={() => coverPhotoInputRef.current?.click()}
                  className="bg-background/80 backdrop-blur"
                >
                  {isUploadingCoverPhoto ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-col md:flex-row gap-8 items-start">
            {/* Profile Image */}
            <div className="w-48 flex-shrink-0">
              <div className="w-48 h-48 rounded-2xl bg-secondary overflow-hidden">
              {displayProfileImage && !profileImageFailed ? (
                <div className="relative w-full h-full">
                  <img
                    src={thumb(displayProfileImage, 96)}
                    alt=""
                    width={96}
                    height={96}
                    decoding="async"
                    className="absolute inset-0 w-full h-full object-cover blur-2xl scale-110"
                    onError={(e) => { if (reallyBroken(e)) handleImageError(e); }}
                  />
                  <img
                    src={thumb(displayProfileImage, 192)}
                    alt={displayName || artist.name}
                    width={192}
                    height={192}
                    decoding="async"
                    className="relative w-full h-full object-contain"
                    onError={(e) => { if (reallyBroken(e)) setProfileImageFailed(true); }}
                  />
                </div>
              ) : (
                <div className="w-full h-full gradient-primary opacity-40 flex items-center justify-center">
                  <span className="text-6xl font-heading font-bold text-foreground">
                    {(displayName || artist.name).charAt(0)}
                  </span>
                </div>
              )}
              </div>
              {isOwner && (
                <div className="mt-3 space-y-2">
                  <input
                    ref={profilePictureInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleProfilePictureChange}
                    disabled={isUploadingProfilePicture}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    disabled={isUploadingProfilePicture}
                    onClick={() => profilePictureInputRef.current?.click()}
                  >
                    {isUploadingProfilePicture ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Camera className="w-4 h-4 mr-2" />}
                    Change Photo
                  </Button>
                </div>
              )}
            </div>

            {/* Info */}
            <div className="flex-1 w-full min-w-0">
              <div className="flex flex-wrap items-start gap-3 sm:flex-nowrap sm:gap-4 mb-2">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  {isOwner && isEditingProfile ? (
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${isArtistOnline ? 'bg-green-500' : 'bg-muted'}`} />
                      <Input
                        value={profileNameDraft}
                        onChange={(e) => setProfileNameDraft(e.target.value)}
                        maxLength={50}
                        className="font-heading text-2xl md:text-4xl font-bold"
                        disabled={isSavingProfile}
                      />
                    </div>
                  ) : (
                    <h1 className="font-heading text-3xl sm:text-4xl font-bold text-foreground min-w-0">
                      <span className="inline-flex max-w-full min-w-0 items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${isArtistOnline ? 'bg-green-500' : 'bg-muted'}`} />
                        <span className="truncate">{displayName}</span>
                        {isNewArtist && (
                          <span className="px-2 py-1 rounded-full bg-primary text-primary-foreground text-xs font-bold">
                            NEW
                          </span>
                        )}
                        {isVerified && <VerifiedBadge size={22} />}
                      </span>
                    </h1>
                  )}
                  {!isOwner && (
                    <div className="mt-2">
                      <ClaimArtistPage artistId={artist.id} artistName={displayName || artist.name} isClaimed={Boolean(artistAccount?.user_id)} />
                    </div>
                  )}
                  {isOwner || holding.holdsEnough ? (
                    <p className="text-sm text-muted-foreground mt-2">
                      <span className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${isArtistOnline ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} aria-hidden="true" />
                      {artistPresenceLabel}
                    </p>
                  ) : holding.coin && user ? (
                    /* A holder perk means nothing to somebody not signed in:
                       there is no wallet to link and nothing to hold yet. */
                    <p className="text-xs text-muted-foreground mt-2">
                      Hold ${HOLDER_PERK_USD.toFixed(2)} of {artist.name}'s coin to see when {artist.name} is online.{' '}
                      {!holding.wallet ? (
                        <Link to="/profile?settings=1" className="underline underline-offset-4 hover:text-foreground">Link a wallet</Link>
                      ) : !isNativeApp() ? (
                        <>
                          <button type="button" onClick={() => setKeyOpen(true)} className="underline underline-offset-4 hover:text-foreground">Get the coin</button>
                          <GetKeyModal
                            open={keyOpen}
                            onOpenChange={setKeyOpen}
                            coinAddress={holding.coin.coinAddress}
                            symbol={WORLDS.find((w) => w.artistId === artist.id)?.tokenSymbol ?? `${holding.coin.zoraHandle.toUpperCase()}`}
                            artistName={artist.name}
                            worldSlug={WORLDS.find((w) => w.artistId === artist.id)?.slug ?? null}
                          />
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  <ArtistLinks profile={artistProfile as Record<string, unknown> | null} className="mt-3" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/*
                    The claim door is closed. "This is my page" showed on every
                    artist to every visitor, which made ownership look like one
                    tap away and put the burden of proof on a review queue that
                    nobody worked. Artist accounts are now created by us and
                    handed to the artist directly, so there is nothing to claim.
                    See scripts/create-artist-accounts.mjs.
                  */}
                  {/* Not on your own page. Offering an artist a Follow button
                      for themselves is the kind of small wrongness that makes
                      a product feel unfinished. */}
                  {user && !isOwner && (
                    <Button
                      onClick={handleToggleFollow}
                      variant={isFollowingArtist ? "secondary" : "default"}
                    >
                      {isFollowingArtist ? (
                        <>
                          <UserCheck className="w-4 h-4 mr-2" />
                          Following
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-4 h-4 mr-2" />
                          Follow
                        </>
                      )}
                    </Button>
                  )}
                  {/* Same block control as an audience profile. Posts by an
                      artist link here, so this is where somebody bothered by
                      one comes to make it stop. Hidden on your own page and
                      until the artist's account is known. */}
                  {/* Fans message a musician by holding their coin. The gate
                      explains what is missing when they do not. */}
                  {!isOwner && ownerUserId && (
                    <>
                      <Button
                        variant="secondary"
                        className="min-h-11"
                        disabled={dmOpening}
                        onClick={() => void handleMessageArtist()}
                      >
                        {dmOpening ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <MessageSquare className="w-4 h-4 mr-2" />
                        )}
                        Message
                      </Button>
                      <ArtistDmGateDialog
                        open={dmGateOpen}
                        onOpenChange={setDmGateOpen}
                        artistName={displayName || artist.name}
                        access={dmGate.access}
                        checking={dmOpening}
                        onRecheck={() => void handleMessageArtist(true)}
                        symbol={WORLDS.find((w) => w.artistId === artist.id)?.tokenSymbol}
                      />
                    </>
                  )}
                  {user && !isOwner && ownerUserId && (
                    <BlockButton userId={ownerUserId} displayName={displayName || artist.name} />
                  )}
                  {isOwner && (
                    <>
                      {isEditingProfile ? (
                        <>
                          <Button
                            variant="ghost"
                            disabled={isSavingProfile}
                            onClick={() => {
                              setIsEditingProfile(false);
                              setProfileNameDraft(((artistProfile as any)?.profile_name || artist?.name || '').toString());
                              setBioDraft(((artistProfile as any)?.bio || artist?.bio || '').toString());
                            }}
                          >
                            <XIcon className="w-4 h-4 mr-2" />
                            Cancel
                          </Button>
                          <Button
                            disabled={isSavingProfile}
                            onClick={() => void saveProfile()}
                          >
                            {isSavingProfile ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
                            Save
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button asChild>
                            <Link to="/studio">
                              <Mic2 className="w-4 h-4 mr-2" />
                              Open the Studio
                            </Link>
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => setIsEditingProfile(true)}
                          >
                            <Edit3 className="w-4 h-4 mr-2" />
                            Edit
                          </Button>
                          <Button asChild variant="outline">
                            <Link to="/profile?settings=1" aria-label="Account settings: wallet, links, email and password">
                              Settings
                            </Link>
                          </Button>
                        </>
                      )}
                      <select
                        value={profileTheme}
                        onChange={(e) => void updateProfileTheme(e.target.value)}
                        disabled={isUploadingProfilePicture || isUploadingCoverPhoto || isSavingProfile}
                        className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="default">Default</option>
                        <option value="gold">Gold</option>
                        <option value="neon">Neon</option>
                        <option value="midnight">Midnight</option>
                      </select>
                    </>
                  )}
                </div>
                
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="default" className="gap-2">
                      <Share2 className="w-4 h-4" />
                      Share
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48">
                    <DropdownMenuItem onClick={handleShare} className="gap-2">
                      <Share2 className="w-4 h-4" />
                      Share
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleCopyLink} className="gap-2">
                      {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                      Copy Link
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleShareToX} className="gap-2">
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
                      </svg>
                      Share on X
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {/* The way into an artist's world. It sits on its own line rather
                  than in the button row, so on a narrow phone it cannot get
                  squeezed off the edge next to Follow and Share. */}
              {WORLDS_ENABLED && (() => {
                const world = getWorldByArtistId(artist.id);
                if (!world) return null;
                return (
                  <Link
                    to={`/world/${world.slug}`}
                    className="mb-4 flex w-full items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 transition-colors hover:bg-amber-400/20"
                  >
                    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-amber-400 text-black">
                      <KeyRound className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        Enter {displayName || artist.name}'s World
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        A place this artist built. Step inside and look around.
                      </span>
                    </span>
                  </Link>
                );
              })()}
              
              {/* The artist's coin, folded away until somebody asks for it.
                  Anyone who came here for the music is not shown a market. */}
              <div className="mb-4">
                <ArtistCoinPanel artistId={artist.id} />
              </div>

              {/* The songs, streams and followers used to be written out here
                  as grey text and then again as tiles a few lines below. The
                  tiles say it better and can be tapped, so this row is gone. */}

              {isOwner && isEditingProfile ? (
                <div className="mb-6 max-w-2xl space-y-2">
                  <Textarea
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    rows={3}
                    maxLength={500}
                    disabled={isSavingProfile}
                    placeholder="Tell listeners about you..."
                  />
                  <div className="text-xs text-muted-foreground text-right">
                    {bioDraft.length}/500
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground mb-6 max-w-2xl">
                  {displayBio}
                </p>
              )}

              {/* What this artist has done here, with some life in it. */}
              <ArtistStats
                className="mb-6"
                isOwner={isOwner}
                artistName={artist?.name}
                onSeeSongs={() => document.getElementById('artist-music')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                songs={artistSongs.length}
                streams={artistStats.totalPlays}
                followers={artistFollowers}
                likes={artistStats.totalLikes}
                topSongs={artistSongs
                  .map((song) => ({
                    id: song.id,
                    title: song.title,
                    plays: popularityData?.find((d) => d.song_id === song.id)?.play_count ?? song.plays ?? 0,
                  }))
                  .sort((a, b) => b.plays - a.plays)}
              />

              {/* Location Badge */}
              {artist.location && (
                <div className="inline-block px-4 py-2 rounded-full bg-primary/10 border border-border">
                  <span className="text-sm text-primary font-medium">{artist.location}</span>
                </div>
              )}
            </div>
          </div>
        </motion.section>

        <section id="artist-music" className="scroll-mt-24">
          <h2 className="font-heading text-xl font-semibold text-foreground mb-6">
            {isOwner ? 'My Music' : 'Discography'}
          </h2>
          {(() => {
            const sortByRecent = (songs: typeof artistSongs) =>
              [...songs].sort((a, b) => {
                const timeA = a.addedAt ? new Date(a.addedAt).getTime() : 0;
                const timeB = b.addedAt ? new Date(b.addedAt).getTime() : 0;
                if (timeA !== timeB) return timeB - timeA;
                const idA = Number(a.id) || 0;
                const idB = Number(b.id) || 0;
                return idB - idA;
              });

            // Group dynamically by the song's volume so every catalog (past
            // and future) gets its own section automatically; singles are
            // gathered into one "Singles" section. Newest release first.
            const groups = new Map<string, typeof artistSongs>();
            artistSongs.forEach((song) => {
              const label = song.volume
                ? song.volume === 'Single' ? 'Singles' : song.volume
                : 'Vol1';
              const list = groups.get(label);
              if (list) {
                list.push(song);
              } else {
                groups.set(label, [song]);
              }
            });

            // A release the artist numbered plays in track order; anything
            // else, newest first, as before.
            const inReleaseOrder = (songs: typeof artistSongs) =>
              songs.some((s) => s.trackNumber)
                ? [...songs].sort((a, b) => (a.trackNumber ?? 999) - (b.trackNumber ?? 999))
                : sortByRecent(songs);
            const sections = Array.from(groups.entries())
              .map(([label, songs]) => ({ label, songs: inReleaseOrder(songs) }))
              .sort((a, b) => {
                const timeA = a.songs[0]?.addedAt ? new Date(a.songs[0].addedAt!).getTime() : 0;
                const timeB = b.songs[0]?.addedAt ? new Date(b.songs[0].addedAt!).getTime() : 0;
                return timeB - timeA;
              });

            // A release is presented as a release: its cover, its name, what
            // it is, and then the songs. The old version stacked bare headings
            // over boxes that scrolled inside a page that also scrolled, which
            // is the detail that made a catalogue look like a spreadsheet.
            return (
              <div className="space-y-10">
                {sections.map((section) => {
                  const cover = section.songs.find((s) => s.coverImage)?.coverImage;
                  const year = (() => {
                    const newest = section.songs
                      .map((s) => (s.addedAt ? new Date(s.addedAt).getFullYear() : null))
                      .filter((y): y is number => Boolean(y))
                      .sort((a, b) => b - a)[0];
                    return newest ?? null;
                  })();
                  return (
                    <div key={section.label}>
                      <div className="mb-4 flex items-center gap-3 sm:gap-4">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-white/5 sm:h-16 sm:w-16">
                          {cover ? (
                            <img
                              src={thumb(cover, 160)}
                              alt=""
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate font-heading text-base font-semibold text-foreground sm:text-lg">
                            {section.label}
                          </h3>
                          <p className="truncate text-xs text-muted-foreground sm:text-sm">
                            {section.songs.length === 1 ? '1 song' : `${section.songs.length} songs`}
                            {year ? ` · ${year}` : ''}
                          </p>
                        </div>
                      </div>
                      {/* Every song on a release wears the same sleeve, so a
                          grid of big covers is the same picture printed twenty
                          times. A release reads as a track list under its own
                          cover. Singles each have their own art, so those keep
                          their cards. */}
                      {section.label === 'Singles' ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                          {section.songs.map((song, index) => (
                            <SongCard key={song.id} song={song} index={index} />
                          ))}
                        </div>
                      ) : (
                        <div className="divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
                          {section.songs.map((song, index) => (
                            <SongCard key={song.id} song={song} index={index} variant="compact" />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </section>

        {/* Their visual work. Hidden entirely when there is none, rather than
            showing an empty shelf on somebody's page. */}
        <ArtistGallerySection artistId={id} />

        {/* Posts sit at the foot of the page, under the music and the pictures,
            and read as a column rather than a wall: a post is the widest thing
            here, so it is held to a comfortable measure instead of stretching
            the whole way across a desktop. */}
        <section className="mb-10">
          <div className="mb-4 flex items-baseline gap-2">
            <h2 className="font-heading text-xl font-semibold text-foreground">Posts</h2>
            {timelinePosts.length > 0 && (
              <span className="text-sm text-muted-foreground">
                {timelinePosts.length === 1 ? '1 post' : `${timelinePosts.length} posts`}
              </span>
            )}
          </div>
          {isOwner && (
            <PostComposer
              onPost={async (content, type, songId, extras) => {
                await createPost(content, type, songId, undefined, extras);
                if (timelineUserId) {
                  queryClient.invalidateQueries({ queryKey: ['artist-timeline-posts', timelineUserId] });
                }
              }}
            />
          )}
          <div className="mt-4 max-w-2xl space-y-4">
            {isTimelineLoading ? (
              <div className="flex items-center justify-center py-8">
                <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            ) : timelinePosts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border/70 px-4 py-10 text-center">
                <p className="text-sm font-medium text-foreground">
                  {isOwner ? 'Nothing posted yet' : `${artist?.name ?? 'This artist'} has not posted yet`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {isOwner
                    ? 'A line about a record, a photo from the session, whatever you want people to see.'
                    : 'The music is above. Posts show up here when they write one.'}
                </p>
              </div>
            ) : (
              timelinePosts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  onLike={toggleLikePost}
                  onDelete={deletePost}
                  onEdit={editPost}
                  onEditComment={editComment}
                  onFollow={followUser}
                  isFollowing={timelineUserId ? isFollowingUser(timelineUserId) : false}
                  onGetComments={getPostComments}
                  onAddComment={addComment}
                  onUntagSelf={untagSelf}
                />
              ))
            )}
          </div>
        </section>

        {relatedArtists.length > 0 && (
          <section className="mt-10">
            <h2 className="font-heading text-xl font-semibold text-foreground mb-6">Related Artists</h2>
            <div className="flex gap-4 overflow-x-auto pb-2 -mx-1 px-1">
              {relatedArtists.map((relatedArtist, index) => (
                <div key={relatedArtist.id} className="w-44 sm:w-52 shrink-0">
                  <ArtistCard artist={relatedArtist} index={index} />
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <AudioPlayer />
    </div>
  );
}

/**
 * The artist's visual work, above the timeline.
 *
 * Its own component so the query only runs where the section renders, and so
 * the whole block disappears when the artist has published nothing. An empty
 * "Gallery" heading on somebody's page reads as a feature they failed to use.
 */
function ArtistGallerySection({ artistId }: { artistId: string | undefined }) {
  const { data: media = [] } = useArtistGallery(artistId);
  const { artistId: myArtistId } = useAuth();
  const isOwner = !!artistId && !!myArtistId && String(myArtistId) === String(artistId);
  // Visitors see the section only when there is something to see; the
  // artist always sees it, because that is where they manage the work.
  if (!media.length && !isOwner) return null;
  return (
    <section className="mb-10">
      <h2 className="font-heading text-xl font-semibold text-foreground mb-6">Gallery</h2>
      <ArtistGallery artistId={artistId} />
    </section>
  );
}

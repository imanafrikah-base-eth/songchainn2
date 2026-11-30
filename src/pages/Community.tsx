import { artistPath } from '@/lib/slugRoutes';
import { ARTISTS } from '@/data/musicData';
import { usePublishedCatalog } from '@/hooks/usePublishedCatalog';
import { useState, useEffect, useMemo, useCallback, useRef, type SyntheticEvent } from 'react';
import { ArtistName } from '@/components/ArtistName';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Users, 
  UserPlus, 
  Check, 
  Search, 
  Clock, 
  Heart,
  MessageCircle,
  Music,
  Sparkles,
  TrendingUp,
  Filter,
  Grid3X3,
  List,
  MapPin,
  Headphones
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { getAllProfiles, upsertProfile } from '@/lib/localDb';
import { useAuth } from '@/context/AuthContext';
import { useSocial } from '@/hooks/useSocial';
import { useTopProfiles } from '@/hooks/usePopularity';
import { formatPresenceLabel, useOnlineUsers } from '@/hooks/useUserPresence';
import { Navigation } from '@/components/Navigation';
import { AudioPlayer } from '@/components/AudioPlayer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useArtistDirectory } from '@/hooks/useArtistDirectory';
import { AnimatedBackground } from '@/components/ui/animated-background';
import { hasRealName } from '@/lib/realName';
const logo = '/songchainn-logo.webp';

/* Community only shows people with a name they chose. The RPC already drops
   rows whose name is empty, an email, a wallet handle or the email's local
   part; this repeats the checks that can run without the email, so the direct
   table fallback and the live realtime inserts obey the same rule. */
function rawHasRealName(raw: any): boolean {
  if (!raw) return false;
  const name =
    (typeof raw.display_name === 'string' && raw.display_name.trim()) ||
    (typeof raw.profile_name === 'string' && raw.profile_name.trim()) ||
    (typeof raw.username === 'string' && raw.username.trim()) ||
    '';
  return hasRealName(name);
}

interface UserProfile {
  id: string;
  user_id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  cover_photo_url: string | null;
  bio: string | null;
  location: string | null;
  created_at: string;
  updated_at?: string | null;
  follower_count?: number;
  post_count?: number;
  play_count?: number;
  is_following?: boolean;
}

function normalizeProfile(raw: any): UserProfile | null {
  if (!raw) return null;
  const userId = raw.user_id ?? raw.id;
  if (!userId) return null;
  const displayName =
    raw.display_name ??
    raw.profile_name ??
    raw.username ??
    'Listener';
  const username = raw.username ?? null;
  const avatarUrl =
    raw.avatar_url ??
    raw.profile_picture_url ??
    null;
  const coverPhotoUrl = raw.cover_photo_url ?? null;
  const bio = raw.bio ?? null;
  const location = raw.location ?? null;
  const createdAt =
    typeof raw.created_at === 'string'
      ? raw.created_at
      : new Date().toISOString();
  const updatedAt =
    typeof raw.updated_at === 'string'
      ? raw.updated_at
      : null;

  return {
    id: String(raw.id ?? userId),
    user_id: String(userId),
    display_name: displayName,
    username,
    avatar_url: avatarUrl,
    cover_photo_url: coverPhotoUrl,
    bio,
    location,
    created_at: createdAt,
    updated_at: updatedAt,
    follower_count: typeof raw.follower_count === 'number' ? raw.follower_count : 0,
    post_count: typeof raw.post_count === 'number' ? raw.post_count : 0,
    play_count: typeof raw.play_count === 'number' ? raw.play_count : 0,
    is_following: Boolean(raw.is_following),
  };
}

function safeInitials(displayName: string | null | undefined, username: string | null | undefined, fallback: string): string {
  const source =
    (displayName && typeof displayName === 'string' && displayName.trim()) ||
    (username && typeof username === 'string' && username.trim()) ||
    fallback;
  const trimmed = String(source).trim();
  if (!trimmed) return fallback.toUpperCase();
  const first = trimmed[0];
  return typeof first === 'string' ? first.toUpperCase() : fallback.toUpperCase();
}

function safeDisplayName(displayName: string | null | undefined, username: string | null | undefined): string {
  if (displayName && typeof displayName === 'string' && displayName.trim()) {
    return displayName.trim();
  }
  if (username && typeof username === 'string' && username.trim()) {
    return username.trim();
  }
  return 'Listener';
}

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.05 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

export default function Community() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { following, followUser, isFollowing } = useSocial();
  const { topProfiles } = useTopProfiles(100);
  /* Who is an artist and who is still audience, in one lookup for the whole
     page rather than a query per tap. Somebody counts as an artist once a
     record of theirs is actually out. */
  const directory = useArtistDirectory();
  // The artists who have a page: the founding catalogue plus anyone with a
  // record live. An artist account with nothing out is not in here.
  const { artists: publishedArtists } = usePublishedCatalog();
  const artistsWithMusic = useMemo(() => {
    const ids = new Set<string>(ARTISTS.map((a) => a.id));
    for (const a of publishedArtists) ids.add(a.id);
    return ids;
  }, [publishedArtists]);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [filteredUsers, setFilteredUsers] = useState<UserProfile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isResorting, setIsResorting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'popular' | 'active'>('active');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [peopleTab, setPeopleTab] = useState<'everyone' | 'artists' | 'audience'>('everyone');
  const [presenceRefreshAt, setPresenceRefreshAt] = useState(Date.now());
  const { onlineUserIds, lastSeenByUserId } = useOnlineUsers(users.map((profile) => profile.user_id), { includeLastSeen: true });
  const onlineUsers = users.filter((profile) => onlineUserIds.has(profile.user_id));
  const handleImageError = (event: SyntheticEvent<HTMLImageElement>) => {
    const target = event.currentTarget;
    if (target.dataset.fallbackApplied === 'true') return;
    target.dataset.fallbackApplied = 'true';
    target.src = '/placeholder.svg';
  };

  // Touch our own profile's updated_at so we appear near the top of "Recent" list
  useEffect(() => {
    if (!user?.id || user.id.startsWith('fc-') || user.id.startsWith('fb-')) return;
    void supabase
      .from('audience_profiles')
      .update({ updated_at: new Date().toISOString() } as any)
      .eq('user_id', user.id)
      .then(() => {});
  }, [user?.id]);

  const fetchUsers = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);

    // Each call gets its own timeout so a slow RPC doesn't eat the fallback budget
    const makeTimeout = (ms: number) => new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('fetch:timeout')), ms)
    );

    let profiles: any[] | null = null;
    let fetchError: any = null;

    // Primary: SECURITY DEFINER RPC (bypasses RLS, includes farcaster_profiles UNION)
    const rpcResult = await Promise.race([
      (supabase as any).rpc('get_community_profiles', { p_limit: 300, p_offset: 0 }).then((r: any) => r),
      makeTimeout(8000),
    ]).catch((err: any) => ({ data: null, error: err })) as any;

    if (!rpcResult.error && Array.isArray(rpcResult.data)) {
      profiles = rpcResult.data;
    } else {
      // Fallback: direct table query — RLS has USING(true) policies so all rows visible
      const directResult = await Promise.race([
        supabase
          .from('audience_profiles')
          .select('id,user_id,display_name,profile_name,username,avatar_url,profile_picture_url,cover_photo_url,bio,location,is_public,created_at,updated_at')
          .not('display_name', 'is', null)
          .not('display_name', 'ilike', '%@%')
          .not('display_name', 'ilike', 'wallet-0x%')
          .order('updated_at', { ascending: false })
          .limit(300)
          .then((r) => r),
        makeTimeout(8000),
      ]).catch((err: any) => ({ data: null, error: err })) as any;
      profiles = directResult.data;
      fetchError = directResult.error;
    }

    if (!Array.isArray(profiles)) {
      if (import.meta.env.DEV) {
        console.error('Error fetching community profiles:', fetchError);
      }
      // Show empty state with retry — never wall the user with a hard error
      setUsers([]);
      setFilteredUsers([]);
      setLoadError('Could not load members. Tap retry to try again.');
      setIsLoading(false);
      return;
    }

    const normalizedProfiles: UserProfile[] = ((profiles as any[]) || [])
      .filter(rawHasRealName)
      .map((p) => normalizeProfile(p))
      .filter((p): p is UserProfile => Boolean(p));

    const dedupedByUserId = new Map<string, UserProfile>();
    normalizedProfiles.forEach((p) => {
      if (!dedupedByUserId.has(p.user_id)) dedupedByUserId.set(p.user_id, p);
    });
    const uniqueProfiles = Array.from(dedupedByUserId.values());
    uniqueProfiles.forEach((profile) => upsertProfile(profile as any));

    // Show profiles immediately so UI is not empty while counts load
    setUsers(uniqueProfiles);
    setFilteredUsers(uniqueProfiles);
    setIsLoading(false);

    // Enrich with counts in the background — non-blocking
    const userIds = uniqueProfiles.map(p => p.user_id);
    if (!userIds.length) return;

    try {
      // Hard caps below match the per-page community size (300 profiles).
      // Without them, each tab open could pull every analytics/follow row
      // for the entire community → tens-of-MB payloads at scale.
      const playsQuery = supabase
        .from('song_analytics')
        .select('user_id')
        .eq('event_type', 'play')
        .in('user_id', userIds)
        .limit(5000);

      const [followersRes, postsRes, playsRes] = await Promise.all([
        supabase.from('user_follows').select('following_id').in('following_id', userIds).limit(5000),
        supabase.from('social_posts').select('user_id').in('user_id', userIds).limit(5000),
        playsQuery,
      ]);

      const followerCounts = new Map<string, number>();
      followersRes.data?.forEach(f => {
        followerCounts.set(f.following_id, (followerCounts.get(f.following_id) || 0) + 1);
      });

      const postCounts = new Map<string, number>();
      postsRes.data?.forEach(p => {
        postCounts.set(p.user_id, (postCounts.get(p.user_id) || 0) + 1);
      });

      const playCounts = new Map<string, number>();
      playsRes.data?.forEach(p => {
        if (!p.user_id) return;
        playCounts.set(p.user_id, (playCounts.get(p.user_id) || 0) + 1);
      });

      const enrichedUsers: UserProfile[] = uniqueProfiles.map(profile => ({
        ...profile,
        follower_count: followerCounts.get(profile.user_id) || 0,
        post_count: postCounts.get(profile.user_id) || 0,
        play_count: playCounts.get(profile.user_id) || 0,
      }));

      setUsers(enrichedUsers);
      setFilteredUsers(enrichedUsers);
    } catch {
      // Counts failed — profiles already shown without them, which is fine
    }
  }, []);

  const fetchUsersRef = useRef(fetchUsers);
  fetchUsersRef.current = fetchUsers;

  useEffect(() => {
    void fetchUsersRef.current();
  }, []);

  const handleSortChange = useCallback((newSort: 'newest' | 'popular' | 'active') => {
    if (newSort === sortBy) return;
    setIsResorting(true);
    setSortBy(newSort);
    // 280ms skeleton flash before animating in newly-sorted cards
    setTimeout(() => setIsResorting(false), 280);
  }, [sortBy]);

  useEffect(() => {
    const channel = supabase
      .channel('community-presence')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'audience_profiles' },
        (payload) => {
          const updated = payload.new as UserProfile;
          const nextUserId = updated?.user_id ?? (updated as any)?.id;
          if (!nextUserId) return;
          const id = String(nextUserId);
          // Losing a real name takes somebody off the page; gaining one (the
          // name step just saved) puts them on it.
          if (!rawHasRealName(updated)) {
            setUsers((prev) => prev.filter((profile) => profile.user_id !== id));
            return;
          }
          setUsers((prev) => {
            if (!prev.some((profile) => profile.user_id === id)) {
              // Somebody new. The live row skips the server's filter (test
              // accounts, hidden profiles), so ask the same RPC the page loads
              // from and add them only if it lists them (1 Dec 2026).
              void (supabase as any)
                .rpc('get_community_profiles', { p_limit: 300, p_offset: 0 })
                .then(({ data }: { data: any[] | null }) => {
                  const row = Array.isArray(data) ? data.find((r) => String(r.user_id) === id) : null;
                  const added = row && rawHasRealName(row) ? normalizeProfile(row) : null;
                  if (!added) return;
                  setUsers((cur) => (cur.some((profile) => profile.user_id === id) ? cur : [...cur, added]));
                });
              return prev;
            }
            return prev.map((profile) =>
              profile.user_id === id
                ? { ...profile, ...updated, user_id: id }
                : profile
            );
          });
        }
      )
      // Live follower count: any INSERT/DELETE on user_follows updates the target profile's count
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'user_follows' },
        (payload) => {
          const followingId = String((payload.new as any)?.following_id || '');
          if (!followingId) return;
          setUsers((prev) =>
            prev.map((p) =>
              p.user_id === followingId
                ? { ...p, follower_count: (p.follower_count || 0) + 1 }
                : p
            )
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'user_follows' },
        (payload) => {
          const followingId = String((payload.old as any)?.following_id || '');
          if (!followingId) return;
          setUsers((prev) =>
            prev.map((p) =>
              p.user_id === followingId
                ? { ...p, follower_count: Math.max(0, (p.follower_count || 0) - 1) }
                : p
            )
          );
        }
      )
      // New audience profile: add immediately so the member count and grid update live
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'audience_profiles' },
        (payload) => {
          if (!rawHasRealName(payload.new)) return;
          const profile = normalizeProfile(payload.new as any);
          if (!profile) return;
          upsertProfile(profile as any);
          setUsers((prev) => {
            if (prev.some((p) => p.user_id === profile.user_id)) return prev;
            return [...prev, profile];
          });
        }
      )
      // Farcaster profiles: synthetic UUID is computed server-side, so refetch to get
      // the correctly keyed entry rather than trying to replicate md5 in the browser.
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'farcaster_profiles' },
        () => { void fetchUsersRef.current(); }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'farcaster_profiles' },
        () => { void fetchUsersRef.current(); }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const derivedUsers = useMemo(() => {
    const query = searchQuery.toLowerCase();
    const base = users.map((u) => ({
      ...u,
      display_name: safeDisplayName(u.display_name, u.username),
    }));

    let filtered = base.filter((u) => {
      const name = (u.display_name || u.username || '').toLowerCase();
      const bio = (u.bio || '').toLowerCase();
      return name.includes(query) || bio.includes(query);
    });

    // Artists and audience are different rooms. Everyone used to be poured into
    // one list, so a person looking for musicians waded through listeners and a
    // brand new account with no songs sat among the artists.
    if (peopleTab !== 'everyone') {
      const wantArtists = peopleTab === 'artists';
      filtered = filtered.filter((u) => directory.isReleasedArtist(u.user_id) === wantArtists);
    }

    switch (sortBy) {
      case 'newest':
        filtered = filtered.sort((a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
        break;
      case 'popular':
        filtered = filtered.sort((a, b) =>
          (b.follower_count || 0) + (b.post_count || 0) + (b.play_count || 0) -
          ((a.follower_count || 0) + (a.post_count || 0) + (a.play_count || 0))
        );
        break;
      case 'active':
        filtered = filtered.sort((a, b) => {
          // Current user always first
          if (a.user_id === user?.id) return -1;
          if (b.user_id === user?.id) return 1;
          const aTime = new Date(a.updated_at || a.created_at).getTime();
          const bTime = new Date(b.updated_at || b.created_at).getTime();
          return bTime - aTime;
        });
        break;
    }

    return filtered;
  }, [users, searchQuery, sortBy, user?.id, peopleTab, directory]);

  /** How many sit in each room, so a tab says what is behind it before it is tapped. */
  const peopleCounts = useMemo(() => {
    let artists = 0;
    for (const u of users) if (directory.isReleasedArtist(u.user_id)) artists += 1;
    return { everyone: users.length, artists, audience: users.length - artists };
  }, [users, directory]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setPresenceRefreshAt(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(interval);
    };
  }, []);

  const handleFollow = async (userId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) return;
    const wasFollowing = isFollowing(userId);
    const delta = wasFollowing ? -1 : 1;
    // Optimistic count update in local state before DB round-trip
    setUsers((prev) =>
      prev.map((p) =>
        p.user_id === userId
          ? { ...p, follower_count: Math.max(0, (p.follower_count || 0) + delta) }
          : p
      )
    );
    await followUser(userId);
  };

  const goToProfile = (userId: string) => {
    // Their artist page only once a record of theirs is live; until then an
    // artist account is an audience profile (the founder's rule, 19 Sep 2026).
    // Five people who had signed up as artists without dropping a song were a
    // 404 from here. The artist page applies the same rule for links that do
    // not pass through this handler.
    const known = directory.artistIdByUser.get(userId);
    if (known && artistsWithMusic.has(known)) {
      navigate(artistPath(known));
      return;
    }
    navigate(`/audience/${userId}`);
  };

  const isNewUser = (createdAt: string) => {
    const hoursSinceCreation = (Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60);
    return hoursSinceCreation < 24;
  };

  return (
    <div className="min-h-screen bg-background relative">
      <AnimatedBackground variant="default" />
      <Navigation />

      <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 lg:pl-28 pt-4 sm:pt-6 relative z-10">
        <motion.section
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <div className="relative overflow-hidden rounded-2xl glass-card p-4 sm:p-6 md:p-7 shine-overlay">
            <div className="absolute -top-16 -right-10 w-40 h-40 opacity-40">
              <motion.div
                className="absolute inset-0 rounded-full"
                style={{
                  background: 'none',
                  filter: 'blur(40px)',
                }}
                animate={{ scale: [1, 1.1, 1], x: [0, 10, 0], y: [0, -10, 0] }}
                transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
              />
            </div>
            <div className="relative z-10 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="shrink-0 p-2 rounded-xl bg-primary/10">
                  <Users className="w-6 h-6 text-primary" />
                </div>
                <h1 className="font-heading text-[clamp(1.375rem,6.5vw,1.875rem)] leading-tight font-bold text-foreground">
                  Community
                </h1>
                <Badge variant="secondary">
                  {users.length} members
                </Badge>
              </div>
              <p className="text-sm sm:text-base text-muted-foreground">
                Discover and connect with music lovers in the $ongChainn community.
                Follow listeners, find the regulars, and watch new profiles appear.
              </p>
            </div>
          </div>
        </motion.section>

        {onlineUsers.length > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="mb-6"
          >
            <div className="glass-card rounded-2xl p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-green-500" />
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    Online now
                  </h2>
                </div>
                <Badge variant="secondary">
                  {onlineUsers.length} online
                </Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {onlineUsers.slice(0, viewMode === 'grid' ? 8 : 10).map((profile) => {
                  const displayName = safeDisplayName(profile.display_name, profile.username);
                  const initial = safeInitials(profile.display_name, profile.username, 'L');
                  return (
                  <button
                    key={profile.user_id}
                    type="button"
                    className="min-w-0 flex items-center gap-3 rounded-xl bg-background/60 px-3 py-2 text-left hover:bg-background/80 transition-colors"
                    onClick={() => void goToProfile(profile.user_id)}
                  >
                    <Avatar className="shrink-0 w-10 h-10 border border-border">
                      <AvatarImage src={profile.avatar_url || ''} onError={handleImageError} />
                      <AvatarFallback className="bg-primary/20 text-primary text-sm font-bold">
                        {initial}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">
                        <ArtistName name={displayName} userId={profile.user_id} size={14} />
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {formatPresenceLabel(true, lastSeenByUserId[profile.user_id] ?? null)}
                      </p>
                    </div>
                  </button>
                );})}
              </div>
            </div>
          </motion.section>
        )}

        {/* Search and Filters */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row gap-4">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search members..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center gap-2 bg-muted rounded-lg p-1">
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode('grid')}
                className={`p-2 rounded-md transition-colors ${
                  viewMode === 'grid' ? 'bg-background shadow-sm' : 'hover:bg-background/50'
                }`}
              >
                <Grid3X3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="List view"
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-md transition-colors ${
                  viewMode === 'list' ? 'bg-background shadow-sm' : 'hover:bg-background/50'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Who you are looking at. Artists and audience are different rooms,
              and somebody only moves into the artists room once a record of
              theirs is actually out. */}
          <Tabs value={peopleTab} onValueChange={(v) => setPeopleTab(v as typeof peopleTab)}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="everyone" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <Users className="hidden min-[380px]:block w-4 h-4" />
                Everyone
                <span className="text-[11px] tabular-nums text-muted-foreground">{peopleCounts.everyone}</span>
              </TabsTrigger>
              <TabsTrigger value="artists" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <Music className="hidden min-[380px]:block w-4 h-4" />
                Artists
                <span className="text-[11px] tabular-nums text-muted-foreground">{peopleCounts.artists}</span>
              </TabsTrigger>
              <TabsTrigger value="audience" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <Headphones className="hidden min-[380px]:block w-4 h-4" />
                Listeners
                <span className="text-[11px] tabular-nums text-muted-foreground">{peopleCounts.audience}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {/* Sort Tabs */}
          <Tabs value={sortBy} onValueChange={(v) => handleSortChange(v as typeof sortBy)}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="newest" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <Clock className="w-4 h-4" />
                Newest
              </TabsTrigger>
              <TabsTrigger value="popular" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <TrendingUp className="w-4 h-4" />
                Popular
              </TabsTrigger>
              <TabsTrigger value="active" className="flex items-center gap-1.5 px-2.5 sm:px-3">
                <Sparkles className="w-4 h-4" />
                Recent
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </motion.div>

        {loadError && !isLoading && (
          <div className="mb-4 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive flex items-center justify-between gap-4">
            <span>{loadError}</span>
            <button
              onClick={() => { setLoadError(null); void fetchUsersRef.current(); }}
              className="shrink-0 rounded-lg bg-destructive/10 px-3 py-1 text-xs font-medium hover:bg-destructive/20 transition-colors min-h-10"
            >
              Retry
            </button>
          </div>
        )}

        {/* Users List */}
        {isLoading || isResorting ? (
          <div className={`grid gap-4 ${viewMode === 'grid' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4' : 'grid-cols-1'}`}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="glass-card rounded-2xl p-4">
                <div className="flex items-center gap-4">
                  <Skeleton className="w-16 h-16 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-3 w-32" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : derivedUsers.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="text-center py-16"
          >
            <Users className="w-16 h-16 text-muted-foreground/30 mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">No members found</h3>
            <p className="text-muted-foreground">
              {searchQuery ? 'Try a different search term' : 'Be the first to join!'}
            </p>
          </motion.div>
        ) : (
          <motion.div
            key={sortBy}
            variants={containerVariants}
            initial="hidden"
            animate="show"
            className={`grid gap-4 ${viewMode === 'grid' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}
          >
            {derivedUsers.map((profile, index) => (
              <motion.div
                key={profile.id}
                variants={itemVariants}
                whileHover={{ y: -4, scale: 1.01 }}
                className={`group relative glass-card rounded-2xl overflow-hidden cursor-pointer transition-all hover:shadow-float ${
                  viewMode === 'list' ? 'flex items-center' : ''
                }`}
                onClick={() => void goToProfile(profile.user_id)}
              >
                {/* Cover Photo / Background */}
                {viewMode === 'grid' && (
                  <div className="h-20 relative overflow-hidden">
                    {profile.cover_photo_url ? (
                      <img 
                        src={profile.cover_photo_url} 
                        alt="" 
                        className="w-full h-full object-cover"
                        onError={handleImageError}
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-primary/30 via-purple-500/20 to-cyan-500/20" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-background/80 to-transparent" />
                    
                    {/* New User Badge */}
                    {isNewUser(profile.created_at) && (
                      <div className="absolute top-2 right-2">
                        <Badge className="bg-green-500/90 text-white border-0 text-xs">
                          <Sparkles className="w-3 h-3 mr-1" />
                          New
                        </Badge>
                      </div>
                    )}
                  </div>
                )}

                <div className={`p-4 ${viewMode === 'grid' ? '-mt-8 relative z-10' : 'flex-1 flex items-center gap-4'}`}>
                  {/* Avatar */}
                  <div className={`${viewMode === 'grid' ? 'mb-3' : ''}`}>
                    <Avatar className={`${viewMode === 'grid' ? 'w-16 h-16' : 'w-14 h-14'} border-4 border-background shadow-lg`}>
                      <AvatarImage src={profile.avatar_url || ''} onError={handleImageError} />
                      <AvatarFallback className="bg-primary/20 text-primary text-xl font-bold">
                        {safeInitials(profile.display_name, profile.username, 'L')}
                      </AvatarFallback>
                    </Avatar>
                  </div>

                  {/* User Info */}
                  <div className={`${viewMode === 'list' ? 'flex-1 min-w-0' : ''}`}>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`w-2 h-2 rounded-full ${onlineUserIds.has(profile.user_id) ? 'bg-green-500' : 'bg-muted'}`} />
                      <h3 className="font-semibold text-foreground truncate">
                          <ArtistName name={safeDisplayName(profile.display_name, profile.username)} userId={profile.user_id} size={14} />
                      </h3>
                      {!onlineUserIds.has(profile.user_id) && (
                        <span className="text-xs text-muted-foreground">
                          {presenceRefreshAt >= 0 &&
                            formatPresenceLabel(
                              false,
                              lastSeenByUserId[profile.user_id] ??
                                (profile.updated_at ? new Date(profile.updated_at).getTime() : null)
                            )}
                        </span>
                      )}
                      {viewMode === 'list' && isNewUser(profile.created_at) && (
                        <Badge className="bg-green-500/90 text-white border-0 text-xs shrink-0">
                          New
                        </Badge>
                      )}
                    </div>
                    {/* Location */}
                    {profile.location && (
                      <p className="text-sm text-primary flex items-center gap-1 mb-2">
                        <MapPin className="w-3 h-3" />
                        {profile.location}
                      </p>
                    )}

                    {profile.bio && (
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-2">
                        {profile.bio}
                      </p>
                    )}

                    {/* Stats */}
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {profile.follower_count || 0} followers
                      </span>
                      <span className="flex items-center gap-1">
                        <MessageCircle className="w-3 h-3" />
                        {profile.post_count || 0} posts
                      </span>
                    </div>

                    {/* Joined Date */}
                    {(() => {
                      const d = new Date(profile.created_at);
                      const valid = !isNaN(d.getTime());
                      return valid ? (
                        <p className="text-xs text-muted-foreground/60 mt-2 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Joined {formatDistanceToNow(d, { addSuffix: true })}
                        </p>
                      ) : null;
                    })()}
                  </div>

                  {/* Follow Button */}
                  {profile.user_id !== user?.id && (
                    <div className={`${viewMode === 'grid' ? 'mt-4' : 'shrink-0'}`}>
                      <Button
                        size="sm"
                        variant={isFollowing(profile.user_id) ? 'secondary' : 'default'}
                        className={`${viewMode === 'grid' ? 'w-full' : ''} gap-2`}
                        onClick={(e) => handleFollow(profile.user_id, e)}
                      >
                        {isFollowing(profile.user_id) ? (
                          <>
                            <Check className="w-4 h-4" />
                            Following
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-4 h-4" />
                            Follow
                          </>
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Own Profile Badge */}
                  {profile.user_id === user?.id && (
                    <div className={`${viewMode === 'grid' ? 'mt-4' : 'shrink-0'}`}>
                      <Badge variant="outline" className="w-full justify-center">
                        You
                      </Badge>
                    </div>
                  )}
                </div>

                {/* Hover overlay for grid view */}
                {viewMode === 'grid' && (
                  <div className="absolute inset-0 bg-primary/5 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
                )}
              </motion.div>
            ))}
          </motion.div>
        )}

        {/* Stats Footer */}
        {!isLoading && derivedUsers.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="mt-8 text-center text-sm text-muted-foreground"
          >
            <p>
              Showing {derivedUsers.length} of {users.length} community members
            </p>
          </motion.div>
        )}
      </main>

      <AudioPlayer />
    </div>
  );
}

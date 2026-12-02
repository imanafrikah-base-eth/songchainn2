import { Link, useSearchParams } from 'react-router-dom';
import { ArtistName } from '@/components/ArtistName';
import { ArrowLeft, Trophy, Crown } from 'lucide-react';
import { Navigation } from '@/components/Navigation';
import { AudioPlayer } from '@/components/AudioPlayer';
import { usePointsLeaderboard, useUserPoints, useMusicianLeaderboard, type MusicianPeriod } from '@/hooks/useUserPoints';
import { useArtistOwnership } from '@/hooks/useArtistOwnership';
import { artistPath } from '@/lib/slugRoutes';
import { TierBadge, OgBadge } from '@/components/TierBadge';
import { useAuth } from '@/context/AuthContext';

const rankColor = (rank: number) => {
  if (rank === 1) return 'text-yellow-400';
  if (rank === 2) return 'text-slate-300';
  if (rank === 3) return 'text-amber-600';
  return 'text-muted-foreground';
};

const Avatar = ({ url, name }: { url: string | null; name: string }) => (
  <div className="h-9 w-9 rounded-full bg-muted overflow-hidden flex items-center justify-center text-sm font-bold shrink-0">
    {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : (name || '?').charAt(0).toUpperCase()}
  </div>
);

const RankCell = ({ rank }: { rank: number }) => (
  <div className={`w-7 text-center font-heading font-bold shrink-0 ${rankColor(rank)}`}>
    {rank <= 3 ? <Crown className="h-4 w-4 mx-auto" /> : rank}
  </div>
);

// "133 plays, 8 likes, 2 battle wins": only the parts that are not zero.
const musicianStats = (e: { plays: number; pulses: number; likes: number; follows: number; wins: number }) => {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => {
    if (n > 0) parts.push(`${n.toLocaleString()} ${n === 1 ? one : many}`);
  };
  add(e.plays, 'play', 'plays');
  add(e.pulses, 'pulse', 'pulses');
  add(e.likes, 'like', 'likes');
  add(e.follows, 'new follower', 'new followers');
  add(e.wins, 'battle win', 'battle wins');
  return parts.join(', ');
};

type Board = 'fans' | 'musicians';

const Leaderboard = () => {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const board: Board = params.get('board') === 'musicians' ? 'musicians' : 'fans';
  const period: MusicianPeriod = params.get('period') === 'all' ? 'all' : 'week';
  const setBoard = (b: Board) => {
    const next = new URLSearchParams(params);
    if (b === 'fans') next.delete('board');
    else next.set('board', b);
    setParams(next, { replace: true });
  };
  const setPeriod = (p: MusicianPeriod) => {
    const next = new URLSearchParams(params);
    if (p === 'week') next.delete('period');
    else next.set('period', p);
    setParams(next, { replace: true });
  };

  const { data: entries = [], isLoading } = usePointsLeaderboard(100);
  const { data: musicians = [], isLoading: musiciansLoading } = useMusicianLeaderboard(period, 100);
  const { lifetimePoints, tier, isOg } = useUserPoints();
  const { isArtist, artistId } = useArtistOwnership();
  const myMusicianRow = artistId ? musicians.find((m) => m.artistId === artistId) : undefined;

  const tabBtn = (active: boolean) =>
    `flex-1 min-h-11 rounded-lg px-3 text-sm font-medium transition-colors ${
      active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
    }`;
  const periodBtn = (active: boolean) =>
    `min-h-9 rounded-full border px-3 text-xs font-medium transition-colors ${
      active ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
    }`;

  return (
    <div className="min-h-screen bg-background pb-28">
      <Navigation />
      <div className="mx-auto max-w-2xl px-4 py-8">
        <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>

        <div className="flex items-center gap-3 mb-4">
          <Trophy className="h-7 w-7 text-primary" />
          <h1 className="font-heading text-3xl font-bold text-foreground">Leaderboard</h1>
        </div>

        <div className="mb-5 flex gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Leaderboard">
          <button type="button" role="tab" aria-selected={board === 'fans'} className={tabBtn(board === 'fans')} onClick={() => setBoard('fans')}>
            Top Fans
          </button>
          <button type="button" role="tab" aria-selected={board === 'musicians'} className={tabBtn(board === 'musicians')} onClick={() => setBoard('musicians')}>
            Top Musicians
          </button>
        </div>

        {board === 'fans' ? (
          <>
            <p className="text-sm text-muted-foreground mb-6">
              Points come from real listening, likes, pulses and battle votes. The more you move the music, the higher you climb.
              Holding artists' song coins multiplies what each action earns: one song held is 1.1x, three is 1.25x, seven is 1.5x, fifteen or more is 1.75x.
            </p>

            {user && !isArtist && (
              <div className="mb-6 rounded-2xl border border-border bg-primary/5 p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Your standing</p>
                  <p className="text-2xl font-heading font-bold text-gradient">{lifetimePoints.toLocaleString()} pts</p>
                </div>
                <div className="flex items-center gap-2">
                  {isOg && <OgBadge />}
                  <TierBadge tier={tier} />
                </div>
              </div>
            )}
            {user && isArtist && (
              <p className="mb-6 rounded-2xl border border-border bg-primary/5 p-4 text-sm text-muted-foreground">
                Artists are ranked on{' '}
                <button type="button" className="font-medium text-foreground underline" onClick={() => setBoard('musicians')}>
                  Top Musicians
                </button>
                , by what fans do with your music.
              </p>
            )}

            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              {isLoading && <p className="text-sm text-muted-foreground text-center py-10">Loading top fans...</p>}
              {!isLoading && entries.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-10">No points yet. Be the first, start listening.</p>
              )}
              {entries.map((e) => (
                <div
                  key={e.userId}
                  className={`flex items-center gap-3 px-4 py-3 border-b border-border/50 last:border-0 ${
                    e.userId === user?.id ? 'bg-primary/5' : ''
                  }`}
                >
                  <RankCell rank={e.rank} />
                  <Avatar url={e.avatarUrl} name={e.displayName} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate flex items-center gap-1.5">
                      <ArtistName name={e.displayName} userId={e.userId} size={14} />
                      {e.isOg && <OgBadge size="sm" />}
                    </p>
                    <div className="mt-0.5"><TierBadge tier={e.tier} size="sm" /></div>
                  </div>
                  <p className="text-sm font-semibold text-foreground shrink-0">{e.lifetimePoints.toLocaleString()}</p>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-4">
              Verified artists, ranked by what fans do with their music: a play or a pulse is 1, a like is 3, a new follower is 5
              and a battle win is 25. An artist's own plays, likes and follows never count.
            </p>

            <div className="mb-5 flex gap-2">
              <button type="button" className={periodBtn(period === 'week')} aria-pressed={period === 'week'} onClick={() => setPeriod('week')}>
                This week
              </button>
              <button type="button" className={periodBtn(period === 'all')} aria-pressed={period === 'all'} onClick={() => setPeriod('all')}>
                All time
              </button>
            </div>

            {user && isArtist && (
              <div className="mb-6 rounded-2xl border border-border bg-primary/5 p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">Your rank {period === 'week' ? 'this week' : 'all time'}</p>
                  <p className="text-2xl font-heading font-bold text-gradient">
                    {myMusicianRow ? `#${myMusicianRow.rank}` : 'Not ranked yet'}
                  </p>
                </div>
                <p className="text-sm font-semibold text-foreground shrink-0 text-right">
                  {myMusicianRow ? `${myMusicianRow.score.toLocaleString()} pts` : 'Share a song to get going'}
                </p>
              </div>
            )}

            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              {musiciansLoading && <p className="text-sm text-muted-foreground text-center py-10">Loading top musicians...</p>}
              {!musiciansLoading && musicians.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-10">
                  {period === 'week' ? 'No one has moved yet this week. Play something new.' : 'No rankings yet.'}
                </p>
              )}
              {musicians.map((m) => (
                <Link
                  key={m.artistId}
                  to={artistPath(m.artistId, m.displayName)}
                  className={`flex items-center gap-3 px-4 py-3 border-b border-border/50 last:border-0 hover:bg-muted/40 transition-colors ${
                    m.artistId === artistId ? 'bg-primary/5' : ''
                  }`}
                >
                  <RankCell rank={m.rank} />
                  <Avatar url={m.avatarUrl} name={m.displayName} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      <ArtistName name={m.displayName} artistId={m.artistId} size={14} />
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground truncate">{musicianStats(m)}</p>
                  </div>
                  <p className="text-sm font-semibold text-foreground shrink-0">{m.score.toLocaleString()}</p>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
      <AudioPlayer />
    </div>
  );
};

export default Leaderboard;

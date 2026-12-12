import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2, Swords } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AdultOnly } from '@/components/AdultOnly';
import { useVerificationStanding } from '@/components/studio/VerificationCard';
import { shortAddress, useMyWallets } from '@/hooks/useMyWallets';
import { ONE_COIN, useArtistCoin, usePayoutWallet } from '@/hooks/usePayoutWallet';

/**
 * From a first song to the Main Stage, in one list: what is done, what is next, and the one
 * button for it. Tokens are optional for battles, and the list says so.
 */
export type TokenState = 'none' | 'asked' | 'live';

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
          done ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground'
        }`}
      >
        {done ? <Check className="h-3.5 w-3.5" aria-label="Done" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <div className="mt-0.5 text-sm text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

function PayoutStep({ hasSong }: { hasSong: boolean }) {
  const { payout, address, isLoading, confirm } = usePayoutWallet();
  const { active, isLoading: walletsLoading } = useMyWallets();
  const [changing, setChanging] = useState(false);

  if (isLoading || walletsLoading) return <p>Checking your wallet.</p>;

  const payHere = async (to: string) => {
    try {
      await confirm.mutateAsync(to);
      setChanging(false);
      toast.success('Your payout wallet is set', { description: `You get paid at ${shortAddress(to)}.` });
    } catch (e) {
      toast.error('That did not save', { description: (e as Error)?.message || 'Try again in a moment.' });
    }
  };

  const different = !!active && !!address && active.address.toLowerCase() !== address.toLowerCase();

  if (address && !changing) {
    return (
      <>
        <p>You get paid at <span className="font-mono text-foreground">{shortAddress(address)}</span>.</p>
        {different && payout?.confirmed_at && (
          <button type="button" onClick={() => setChanging(true)} className="mt-1 inline-flex min-h-10 items-center text-xs font-semibold text-primary">
            Use {shortAddress(active.address)} instead
          </button>
        )}
      </>
    );
  }
  if (!hasSong) return <p>Opens when your first song is live.</p>;
  if (!active) {
    return (
      <>
        <p>Connect a wallet you control, so your money goes straight to you.</p>
        <Button asChild size="sm" className="mt-2 h-10 rounded-full px-4"><Link to="/profile?settings=1">Connect a wallet</Link></Button>
      </>
    );
  }
  return (
    <AdultOnly reason="money">
      <p>Tokens and battles will pay this wallet. Check every character, because nobody can bring back money sent to the wrong one.</p>
      <p className="mt-2 break-all rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground">{active.address}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" className="h-10 rounded-full px-4" disabled={confirm.isPending} onClick={() => void payHere(active.address)}>
          {confirm.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Pay me at this wallet
        </Button>
        {changing && (
          <Button size="sm" variant="outline" className="h-10 rounded-full px-4" onClick={() => setChanging(false)}>Keep the old one</Button>
        )}
      </div>
    </AdultOnly>
  );
}

/** The one artist coin. Asked for twice on purpose: it cannot be undone once it is launched. */
function CoinStep({ paid }: { paid: boolean }) {
  const { coin, request } = useArtistCoin();
  const [sure, setSure] = useState(false);
  if (!coin) return <p>Checking your coin.</p>;

  const ask = async (cancel: boolean) => {
    try {
      await request.mutateAsync(cancel);
      setSure(false);
      toast(cancel ? 'Request taken back' : 'Your request is in', { description: cancel ? undefined : 'The founder reviews and launches it. You get a message when it is live.' });
    } catch (e) {
      toast.error((e as Error)?.message || 'That did not save. Try again.');
    }
  };

  if (coin.state === 'live') {
    return <p>You have yours{coin.symbol ? `, $${coin.symbol}` : ''}{coin.address ? <>, at <span className="font-mono text-foreground">{shortAddress(coin.address)}</span></> : ''}. One artist has one artist coin.</p>;
  }
  if (coin.state === 'asked') {
    return (
      <>
        <p>Your request is with the founder. You get a message when it is live.</p>
        <button type="button" disabled={request.isPending} onClick={() => void ask(true)} className="mt-1 inline-flex min-h-10 items-center text-xs font-semibold text-primary">Take the request back</button>
      </>
    );
  }
  if (!paid) return <p>Opens when your payout wallet is set. The coin pays that wallet.</p>;
  if (!sure) {
    return (
      <>
        <p>A token for you as an artist, not for one song. You can only ever have one.</p>
        <Button size="sm" variant="outline" className="mt-2 h-10 rounded-full px-4" onClick={() => setSure(true)}>Ask for my artist coin</Button>
      </>
    );
  }
  return (
    <AdultOnly reason="launch">
      <p className="rounded-lg border border-border bg-background px-3 py-2 text-foreground">
        {ONE_COIN} If you already launched one somewhere else, do not ask for another: message the founder. Nobody can promise what it will be worth.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" className="h-10 rounded-full px-4" disabled={request.isPending} onClick={() => void ask(false)}>
          {request.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          I understand, ask for it
        </Button>
        <Button size="sm" variant="outline" className="h-10 rounded-full px-4" onClick={() => setSure(false)}>Not now</Button>
      </div>
    </AdultOnly>
  );
}

export function ArtistPath({ songsLive, token }: { songsLive: number; token: TokenState }) {
  const { address } = usePayoutWallet();
  const { coin } = useArtistCoin();
  const { data: standing } = useVerificationStanding();
  const verified = !!standing?.is_verified;
  // The founding artists' songs came in before the Studio, so a set wallet also means music is out.
  const hasSong = songsLive > 0 || !!address;
  const mainStage = verified && !!address;

  return (
    <section id="artist-path" className="mb-8 scroll-mt-24 rounded-2xl border border-border bg-card p-4 sm:p-5" aria-labelledby="artist-path-heading">
      <h2 id="artist-path-heading" className="font-heading text-lg font-semibold text-foreground">Your road to the Main Stage</h2>
      <ol className="mt-4 space-y-4">
        <Step n={1} done={hasSong} title="Put a song out">
          {hasSong ? 'Your music is live.' : 'Send your first record above. It is free.'}
        </Step>
        <Step n={2} done={!!address} title="Set where you get paid">
          <PayoutStep hasSong={hasSong} />
        </Step>
        <Step n={3} done={verified} title="Get verified">
          {verified
            ? 'The mark is on your name.'
            : standing?.request_status === 'pending'
              ? 'Your request is with the founder.'
              : standing && standing.songs_live >= standing.needed
                ? 'You can ask for it below.'
                : `Opens after ${standing?.needed ?? 10} of your own records are live. You have ${standing?.songs_live ?? 0}.`}
        </Step>
        <Step n={4} done={token === 'live'} title="Take a song on chain (optional)">
          {token === 'live'
            ? 'Your token is live.'
            : token === 'asked'
              ? address
                ? 'Your request is with the founder. You get a message when it is live.'
                : 'Your request is in. It needs your payout wallet before it can launch.'
              : 'Tap "Take it onchain" on any live song below. You do not need a token to battle.'}
        </Step>
        <Step n={5} done={coin?.state === 'live'} title="Your artist coin (optional)">
          <CoinStep paid={!!address} />
        </Step>
      </ol>
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button asChild className="h-11 rounded-full px-5">
          <Link to="/wavewarz-africa"><Swords className="mr-1.5 h-4 w-4" /> Enter WaveWarz Africa</Link>
        </Button>
        <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
          {mainStage ? 'You are ready for the Main Stage.' : hasSong ? 'Open Mic is open to you now. The Main Stage opens after steps 1 to 3.' : 'You can watch and vote now. Open Mic opens with your first song.'}
        </p>
      </div>
    </section>
  );
}

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, ExternalLink, Loader2, Rocket } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import {
  SONG_TAX_PERCENT,
  launchToken,
  planProblems,
  splitOfTrade,
  type ChainTokenKind,
  type LaunchOutcome,
  type LaunchPlan,
} from '@/lib/clankerLaunch';
import { FeesClaim } from './FeesClaim';

interface TokenRow {
  kind: ChainTokenKind;
  ref_id: string;
  artist_id: string | null;
  name: string;
  symbol: string;
  token_address: string | null;
  tx_hash: string | null;
  status: 'sent' | 'live' | 'failed';
  error: string | null;
  creator_wallet: string;
}
interface ArtistRow { artist_id: string; artist_name: string | null; wallet_address: string | null; owner_artist_id: string | null; confirmed_at: string | null; coin_requested_at: string | null }
interface SongRow { id: string; title: string | null; artist_id: string | null; artist_name: string | null; cover_art_url: string | null; distribution: string | null; onchain_requested_at: string | null }

const LOGO = 'https://songchainn.com/songchainn-logo.webp';
const IMAN_WALLET = '0xf73485a61856ab07ad57152151db3ab99df9a8ea';
const db = supabase as unknown as { from: (t: string) => any };

const tickerFrom = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/**
 * Launches SONGCHAINN's own tokens on Clanker V5: $SONGCHAINN, one per artist, one per
 * song. The admin's wallet signs; the artist's wallet owns the token and its fees.
 */
export function TokensPanel() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [kind, setKind] = useState<ChainTokenKind>('platform');
  const [artistId, setArtistId] = useState('');
  const [songId, setSongId] = useState('');
  const [name, setName] = useState('SONGCHAINN');
  const [symbol, setSymbol] = useState('SONGCHAINN');
  const [image, setImage] = useState(LOGO);
  const [creator, setCreator] = useState(IMAN_WALLET);
  const [tax, setTax] = useState(SONG_TAX_PERCENT);
  const [buyerDraft, setBuyerDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [replacesOld, setReplacesOld] = useState(false);

  const { data, error: loadError } = useQuery({
    queryKey: ['chain-tokens-admin'],
    queryFn: async () => {
      const [t, s, a, songs, coins, oldCoins] = await Promise.all([
        db.from('chain_tokens').select('kind, ref_id, artist_id, name, symbol, token_address, tx_hash, status, error, creator_wallet').order('launched_at'),
        db.from('chain_token_settings').select('buyer_wallet').eq('id', 1).maybeSingle(),
        db.from('artist_wallets').select('artist_id, artist_name, wallet_address, owner_artist_id, confirmed_at, coin_requested_at').order('artist_name'),
        db.from('songs').select('id, title, artist_id, artist_name, cover_art_url, distribution, onchain_requested_at').eq('is_published', true).order('created_at', { ascending: false }).limit(500),
        db.from('song_coins').select('song_id').eq('mint_status', 'minted'),
        db.from('artist_coins').select('artist_id, coin_address').not('coin_address', 'is', null),
      ]);
      const failed = [t, s, a, songs, coins, oldCoins].find((r) => r.error);
      if (failed) throw failed.error;
      // A song that already has its Zora coin never gets a second token.
      const coined = new Set(((coins.data ?? []) as Array<{ song_id: string }>).map((c) => c.song_id));
      return {
        tokens: (t.data ?? []) as TokenRow[],
        buyer: (s.data?.buyer_wallet ?? null) as string | null,
        artists: ((a.data ?? []) as ArtistRow[]).filter((r) => r.wallet_address && /^0x[0-9a-fA-F]{40}$/.test(r.wallet_address)),
        oldCoins: new Map(((oldCoins.data ?? []) as Array<{ artist_id: string; coin_address: string }>).map((c) => [c.artist_id, c.coin_address])),
        songs: ((songs.data ?? []) as SongRow[]).filter((r) => !coined.has(r.id)),
      };
    },
  });
  const tokens = data?.tokens ?? [];
  const buyer = data?.buyer ?? null;
  const artists = data?.artists ?? [];
  // A failed launch does not count: it can be launched again.
  const has = (k: ChainTokenKind, ref: string) => tokens.find((t) => t.kind === k && t.ref_id === ref && t.status !== 'failed');
  // Payout rows are keyed by name; songs carry the artist's real id.
  const ownerOf = (id: string) => artists.find((a) => a.artist_id === id)?.owner_artist_id ?? null;
  const songsForArtist = useMemo(
    () => (data?.songs ?? []).filter((s) => !!s.artist_id && s.artist_id === ownerOf(artistId) && !has('song', s.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, artistId],
  );

  const pickKind = (k: ChainTokenKind) => {
    setKind(k);
    setSongId('');
    if (k === 'platform') {
      setName('SONGCHAINN'); setSymbol('SONGCHAINN'); setImage(LOGO); setCreator(IMAN_WALLET);
    } else {
      setName(''); setSymbol(''); setImage(''); setCreator('');
      setArtistId('');
    }
  };
  const pickArtist = (id: string) => {
    setArtistId(id);
    setReplacesOld(false);
    setSongId('');
    const a = artists.find((x) => x.artist_id === id);
    setCreator(a?.wallet_address ?? '');
    if (kind === 'artist' && a) {
      setName(a.artist_name ?? '');
      setSymbol(tickerFrom(a.artist_name ?? ''));
      const pic = (data?.songs ?? []).find((s) => !!s.artist_id && s.artist_id === a.owner_artist_id && s.cover_art_url?.startsWith('https://'));
      setImage(pic?.cover_art_url ?? '');
    }
  };
  const pickSong = (id: string) => {
    setSongId(id);
    const s = (data?.songs ?? []).find((x) => x.id === id);
    if (s) {
      setName(s.title ?? '');
      setSymbol(tickerFrom(s.title ?? ''));
      setImage(s.cover_art_url?.startsWith('https://') ? s.cover_art_url : '');
    }
  };

  // Songs whose artist pressed "Take it onchain", oldest first.
  const asked = (data?.songs ?? [])
    .filter((s) => (s.distribution === 'onchain' || s.onchain_requested_at) && !has('song', s.id))
    .sort((a, b) => String(a.onchain_requested_at ?? '').localeCompare(String(b.onchain_requested_at ?? '')));
  const payeeOf = (s: SongRow) => artists.find((a) => !!a.owner_artist_id && a.owner_artist_id === s.artist_id) ?? null;
  const review = (s: SongRow) => {
    const payee = payeeOf(s);
    if (!payee || busy) return;
    setKind('song');
    setArtistId(payee.artist_id);
    setCreator(payee.wallet_address ?? '');
    pickSong(s.id);
    document.getElementById('token-launch')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Artists who asked for their one artist coin and do not have it yet.
  const askedCoins = artists.filter((a) => a.coin_requested_at && !has('artist', a.artist_id));
  const reviewCoin = (a: ArtistRow) => {
    if (busy) return;
    setKind('artist');
    setSongId('');
    setArtistId(a.artist_id);
    setReplacesOld(false);
    setCreator(a.wallet_address ?? '');
    setName(a.artist_name ?? '');
    setSymbol(tickerFrom(a.artist_name ?? ''));
    const pic = (data?.songs ?? []).find((s) => !!s.artist_id && s.artist_id === a.owner_artist_id && s.cover_art_url?.startsWith('https://'));
    setImage(pic?.cover_art_url ?? '');
    document.getElementById('token-launch')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const oldCoin = kind === 'artist' && artistId ? data?.oldCoins.get(ownerOf(artistId) ?? '') ?? null : null;

  const refId = kind === 'platform' ? 'songchainn' : kind === 'artist' ? artistId : songId;
  const plan: LaunchPlan = {
    kind,
    refId,
    artistId: kind === 'platform' ? null : artistId || null,
    name,
    symbol,
    image,
    creatorWallet: creator,
    buyerWallet: kind === 'platform' ? null : buyer,
    taxPercent: tax,
    description: kind === 'platform' ? 'The SONGCHAINN platform token.' : undefined,
  };
  const problems = [
    ...(refId ? [] : [kind === 'song' ? 'Pick a song.' : 'Pick an artist.']),
    ...(refId && has(kind, refId) ? ['This one already has a token.'] : []),
    ...(oldCoin && !replacesOld ? ['This artist already has an artist coin. One artist has one artist coin: tick the box only if the new one replaces it everywhere.'] : []),
    ...planProblems(plan),
  ];
  const split = splitOfTrade(plan);

  const saveBuyer = async () => {
    const v = buyerDraft.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return toast.error('That is not a wallet address.');
    const { error } = await db.from('chain_token_settings').update({ buyer_wallet: v.toLowerCase(), updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) return toast.error(error.message);
    toast('Buyer wallet saved');
    setBuyerDraft('');
    qc.invalidateQueries({ queryKey: ['chain-tokens-admin'] });
  };

  const launch = async () => {
    if (problems.length) return;
    setBusy('Checking nobody launched it already');
    // Read again right now: this list may be old, and a launch on Base cannot be taken back.
    const { data: fresh, error: freshError } = await db.from('chain_tokens').select('status').eq('kind', kind).eq('ref_id', refId).neq('status', 'failed');
    if (freshError || (fresh ?? []).length) {
      setBusy(null);
      qc.invalidateQueries({ queryKey: ['chain-tokens-admin'] });
      return toast.error(freshError ? 'Could not check for an existing token, so nothing was launched. Try again.' : 'This one already has a token. Nothing was launched.');
    }
    setBusy('Confirm the launch in your wallet');
    const row = {
      kind, ref_id: refId, artist_id: plan.artistId, name: name.trim(), symbol,
      creator_wallet: creator.toLowerCase(), buy_tax: tax, sell_tax: tax,
      dividends_share: kind === 'platform' ? 0 : 5,
      integrator_wallet: plan.buyerWallet, integrator_share: plan.buyerWallet ? 5 : 0,
      launched_by: user?.id ?? null,
    };
    const out = await launchToken(plan, async (txHash) => {
      setBusy('Sent. Waiting for Base to confirm');
      // Recorded the moment it is sent, so a closed tab never loses a live launch.
      const { error } = await db.from('chain_tokens').upsert(
        { ...row, tx_hash: txHash, status: 'sent', error: null, token_address: null, launched_at: new Date().toISOString() },
        { onConflict: 'kind,ref_id' },
      );
      if (error) toast.error(`Launch sent but not recorded: ${error.message}. Tx ${txHash}`);
    });
    if (out.ok === true) {
      const live = out as Extract<LaunchOutcome, { ok: true }>;
      await db.from('chain_tokens').update({ token_address: live.token.toLowerCase(), pool_id: live.poolId, status: 'live', updated_at: new Date().toISOString() })
        .eq('kind', kind).eq('ref_id', refId);
      toast.success(`${symbol} is live`);
    } else {
      const fail = out as { sent: boolean; txHash?: string | null; error: string; failedOnChain?: boolean };
      // Only a launch that reached Base and failed there is marked failed; an unsure send stays 'sent'.
      if (fail.sent && fail.txHash && fail.failedOnChain) {
        await db.from('chain_tokens').update({ status: 'failed', error: fail.error, updated_at: new Date().toISOString() }).eq('kind', kind).eq('ref_id', refId);
      }
      toast.error(fail.error);
    }
    setBusy(null);
    qc.invalidateQueries({ queryKey: ['chain-tokens-admin'] });
  };

  const Pick = ({ k, label }: { k: ChainTokenKind; label: string }) => (
    <button
      onClick={() => pickKind(k)}
      className={`rounded-lg px-3 py-2 text-sm font-medium ${kind === k ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`}
    >{label}</button>
  );
  const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';
  // One row per owner wallet: the escrow keeps one balance per wallet across all its tokens.
  const feeOwners = Object.values(
    tokens
      .filter((t) => t.status === 'live' && t.creator_wallet)
      .reduce<Record<string, { wallet: string; label: string }>>((acc, t) => {
        const w = t.creator_wallet.toLowerCase();
        acc[w] = acc[w] ? { wallet: w, label: `${acc[w].label}, $${t.symbol}` } : { wallet: w, label: `$${t.symbol}` };
        return acc;
      }, {}),
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-heading text-xl font-semibold text-foreground flex items-center gap-2"><Coins className="h-5 w-5 text-primary" /> Tokens</h2>
        <p className="text-sm text-muted-foreground">
          SONGCHAINN's own tokens on Base, launched on Clanker. Your wallet signs. The artist's wallet owns the token and earns from every trade.
        </p>
      </div>

      {loadError && <p className="text-sm text-destructive">Could not load the tokens. Refresh before launching anything.</p>}

      <section className="rounded-xl border border-border p-4 space-y-3">
        <div>
          <h3 className="font-medium text-foreground">Asked for a song token ({asked.length})</h3>
          <p className="text-sm text-muted-foreground">Review fills in the form below. Nothing launches until you sign.</p>
        </div>
        {asked.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody is waiting.</p>
        ) : (
          <ul className="divide-y divide-border">
            {asked.map((s) => {
              const payee = payeeOf(s);
              return (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{s.title || 'Untitled'}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.artist_name || 'Unknown'}, {payee?.wallet_address
                        ? <>pays <span className="font-mono">{short(payee.wallet_address)}</span>{payee.confirmed_at ? ', confirmed by the artist' : ', set by you'}</>
                        : 'waiting for the artist to set a payout wallet'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => review(s)}
                    disabled={!payee || !!busy}
                    className="min-h-10 shrink-0 rounded-lg bg-secondary px-3 py-2 text-sm font-medium text-foreground disabled:opacity-50"
                  >Review</button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {askedCoins.length > 0 && (
        <section className="rounded-xl border border-border p-4 space-y-3">
          <div>
            <h3 className="font-medium text-foreground">Asked for their artist coin ({askedCoins.length})</h3>
            <p className="text-sm text-muted-foreground">One artist has one artist coin, for good. Check they did not launch one somewhere else.</p>
          </div>
          <ul className="divide-y divide-border">
            {askedCoins.map((a) => (
              <li key={a.artist_id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{a.artist_name ?? a.artist_id}</p>
                  <p className="text-xs text-muted-foreground">pays <span className="font-mono">{short(a.wallet_address ?? '')}</span>{a.confirmed_at ? ', confirmed by the artist' : ', set by you'}</p>
                </div>
                <button type="button" onClick={() => reviewCoin(a)} disabled={!!busy} className="min-h-10 shrink-0 rounded-lg bg-secondary px-3 py-2 text-sm font-medium text-foreground disabled:opacity-50">Review</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <FeesClaim owners={feeOwners} />

      <section className="rounded-xl border border-border p-4 space-y-2">
        <h3 className="font-medium text-foreground">Buyer wallet</h3>
        <p className="text-sm text-muted-foreground">
          Takes the 5% share of every artist and song token, then buys the artist's token and $SONGCHAINN for the artist.
          {buyer ? <> Now: <span className="font-mono">{short(buyer)}</span></> : ' Not set yet, so artist and song launches are off.'}
        </p>
        <div className="flex gap-2">
          <input className={field} placeholder="0x..." value={buyerDraft} onChange={(e) => setBuyerDraft(e.target.value)} />
          <button onClick={saveBuyer} className="rounded-lg bg-secondary px-3 py-2 text-sm font-medium">Save</button>
        </div>
      </section>

      <section id="token-launch" className="scroll-mt-24 rounded-xl border border-border p-4 space-y-4">
        <div className="flex flex-wrap gap-2">
          <Pick k="platform" label="$SONGCHAINN" />
          <Pick k="artist" label="Artist token" />
          <Pick k="song" label="Song token" />
        </div>

        {kind !== 'platform' && (
          <select className={field} value={artistId} onChange={(e) => pickArtist(e.target.value)}>
            <option value="">Pick an artist</option>
            {artists.map((a) => (
              <option key={a.artist_id} value={a.artist_id} disabled={kind === 'artist' && !!has('artist', a.artist_id)}>
                {a.artist_name ?? a.artist_id}{kind === 'artist' && has('artist', a.artist_id) ? ' (has a token)' : ''}
              </option>
            ))}
          </select>
        )}
        {kind === 'song' && artistId && (
          <select className={field} value={songId} onChange={(e) => pickSong(e.target.value)}>
            <option value="">{songsForArtist.length ? 'Pick a song' : 'No songs left without a token'}</option>
            {songsForArtist.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-muted-foreground">Name<input className={field} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="text-sm text-muted-foreground">Ticker<input className={field} value={symbol} onChange={(e) => setSymbol(tickerFrom(e.target.value))} /></label>
          <label className="text-sm text-muted-foreground sm:col-span-2">Picture (https)<input className={field} value={image} onChange={(e) => setImage(e.target.value)} /></label>
          <label className="text-sm text-muted-foreground sm:col-span-2">Owner wallet (gets the creator share)<input className={field} value={creator} onChange={(e) => setCreator(e.target.value)} /></label>
          <label className="text-sm text-muted-foreground">Tax on each buy and sell (%)
            <input type="number" min={1} max={10} step={0.5} className={field} value={tax} onChange={(e) => setTax(Number(e.target.value))} />
          </label>
        </div>

        <div className="rounded-lg bg-secondary/50 p-3 text-sm">
          <p className="font-medium text-foreground mb-1">On every trade</p>
          <ul className="space-y-0.5 text-muted-foreground">
            <li>{kind === 'platform' ? 'Owner' : 'Artist'}: <span className="text-foreground">{split.artist}%</span> of the trade</li>
            {kind !== 'platform' && <li>Holders (10,000 tokens or more): <span className="text-foreground">{split.holders}%</span></li>}
            {kind !== 'platform' && <li>Buy for the artist: <span className="text-foreground">{split.buyer}%</span></li>}
            <li>Clanker (contracts and locked pool): <span className="text-foreground">{split.clanker}%</span></li>
          </ul>
        </div>

        {oldCoin && (
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm text-foreground">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={replacesOld} onChange={(e) => setReplacesOld(e.target.checked)} />
            <span>This artist already has a coin at <span className="font-mono">{short(oldCoin)}</span>. The new one replaces it everywhere, and the artist agreed. People holding the old one do not move across.</span>
          </label>
        )}

        {problems.length > 0 && <ul className="text-sm text-destructive list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

        <button
          onClick={launch}
          disabled={!!busy || problems.length > 0}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
          {busy ?? `Launch ${symbol || 'token'}`}
        </button>
        <p className="text-xs text-muted-foreground">A launch is permanent and costs a little gas on Base. Check every line above first.</p>
      </section>

      <section className="space-y-2">
        <h3 className="font-medium text-foreground">Launched</h3>
        {tokens.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
        {tokens.map((t) => (
          <div key={`${t.kind}:${t.ref_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="text-foreground">${t.symbol} <span className="text-muted-foreground">({t.kind})</span></span>
            <span className={t.status === 'live' ? 'text-primary' : t.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{t.status}</span>
            {t.token_address && (
              <a className="inline-flex items-center gap-1 text-primary" href={`https://basescan.org/token/${t.token_address}`} target="_blank" rel="noreferrer">
                {short(t.token_address)} <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {!t.token_address && t.tx_hash && (
              <a className="inline-flex items-center gap-1 text-primary" href={`https://basescan.org/tx/${t.tx_hash}`} target="_blank" rel="noreferrer">
                tx <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

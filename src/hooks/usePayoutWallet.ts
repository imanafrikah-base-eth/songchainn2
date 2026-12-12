import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';

/**
 * Where an artist gets paid: token launches, battle fees and battle wins all read this one row.
 * A wallet connected to the account is not enough on its own; the artist says "pay me here" once.
 */
export interface PayoutWallet {
  artist_id: string;
  artist_name: string;
  wallet_address: string | null;
  /** Null when the founder set it, which only the founder changes. */
  confirmed_at: string | null;
  /** When they asked for their one artist coin. */
  coin_requested_at: string | null;
}

export function usePayoutWallet() {
  const { user, artistId } = useAuth();
  const queryClient = useQueryClient();
  const key = ['payout-wallet', artistId];

  const query = useQuery({
    queryKey: key,
    enabled: !!user?.id && !!artistId,
    staleTime: 60_000,
    queryFn: async (): Promise<PayoutWallet | null> => {
      const { data, error } = await supabase
        .from('artist_wallets' as never)
        .select('artist_id, artist_name, wallet_address, confirmed_at, coin_requested_at')
        .eq('owner_artist_id', artistId as string)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as PayoutWallet | null) ?? null;
    },
  });

  const confirm = useMutation({
    mutationFn: async (address: string) => {
      const { error } = await supabase.rpc('confirm_my_payout_wallet' as never, { p_address: address } as never);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['payout-wallet'] }),
  });

  return { payout: query.data ?? null, address: query.data?.wallet_address ?? null, isLoading: query.isLoading, confirm };
}

export const ONE_COIN = 'One artist has one artist coin, for good. Its name and ticker cannot be changed, and it cannot be deleted.';

export interface ArtistCoinState {
  state: 'live' | 'asked' | 'none';
  symbol: string | null;
  address: string | null;
}

/** Whether this artist already has their one artist coin, wherever it was launched. */
export async function readArtistCoin(artistId: string): Promise<ArtistCoinState> {
  const { data: row, error } = await supabase
    .from('artist_wallets' as never)
    .select('artist_id, coin_requested_at')
    .eq('owner_artist_id', artistId)
    .maybeSingle();
  if (error) throw error;
  const wallet = row as unknown as { artist_id: string; coin_requested_at: string | null } | null;
  const [own, older] = await Promise.all([
    supabase.from('chain_tokens' as never).select('symbol, token_address').eq('kind', 'artist').neq('status', 'failed').in('ref_id', [wallet?.artist_id ?? artistId, artistId]).limit(1),
    supabase.from('artist_coins' as never).select('coin_address').eq('artist_id', artistId).not('coin_address', 'is', null).limit(1),
  ]);
  if (own.error || older.error) throw own.error ?? older.error;
  const token = (own.data as unknown as { symbol: string; token_address: string | null }[])[0];
  const coin = (older.data as unknown as { coin_address: string }[])[0];
  if (token) return { state: 'live', symbol: token.symbol, address: token.token_address };
  if (coin) return { state: 'live', symbol: null, address: coin.coin_address };
  return { state: wallet?.coin_requested_at ? 'asked' : 'none', symbol: null, address: null };
}

export async function requestArtistCoin(cancel = false): Promise<void> {
  const { error } = await supabase.rpc('request_my_artist_coin' as never, { p_cancel: cancel } as never);
  if (error) throw new Error(error.message);
}

export function useArtistCoin() {
  const { user, artistId } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['my-artist-coin', artistId],
    enabled: !!user?.id && !!artistId,
    staleTime: 60_000,
    queryFn: () => readArtistCoin(artistId as string),
  });
  const request = useMutation({
    mutationFn: requestArtistCoin,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['my-artist-coin'] }),
  });
  return { coin: query.data ?? null, request };
}

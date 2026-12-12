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
        .select('artist_id, artist_name, wallet_address, confirmed_at')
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

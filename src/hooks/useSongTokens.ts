import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** Songs with their own SONGCHAINN token on Base: song id to token address. */
export function useSongTokens() {
  return useQuery({
    queryKey: ['song-tokens'],
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data, error } = await supabase
        .from('chain_tokens' as never)
        .select('ref_id, token_address')
        .eq('kind', 'song')
        .eq('status', 'live');
      if (error) throw error;
      const rows = (data ?? []) as unknown as Array<{ ref_id: string; token_address: string | null }>;
      return Object.fromEntries(rows.filter((r) => r.token_address).map((r) => [r.ref_id, r.token_address as string]));
    },
  });
}

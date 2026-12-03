import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * ZAO Music: the artists who release with the collective (ZAOresearch doc 2759).
 * On Sparkz their artist Hearths sit under the ZAO Music parent Hearth; the sparkz-sync
 * function sends them first and re-sends anyone added after they were already mirrored.
 * Anyone may read the list; only an admin may change it (RLS, migration 20261204000100).
 */
export function useZaoMusicArtists() {
  return useQuery<Set<string>>({
    queryKey: ['zao-music-artists'],
    queryFn: async () => {
      // Only artist_id and added_at are readable: who added an artist is not public.
      const { data, error } = await (supabase as any).from('zao_music_artists').select('artist_id');
      if (error) throw error;
      return new Set(((data ?? []) as { artist_id: string }[]).map((r) => r.artist_id));
    },
    staleTime: 30_000,
  });
}

export function useSetZaoMusicArtist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ artistId, member }: { artistId: string; member: boolean }) => {
      const table = (supabase as any).from('zao_music_artists');
      const { error } = member
        ? await table.insert({ artist_id: artistId })
        : await table.delete().eq('artist_id', artistId);
      // Adding someone already in is not a failure.
      if (error && !(member && error.code === '23505')) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['zao-music-artists'] }),
  });
}

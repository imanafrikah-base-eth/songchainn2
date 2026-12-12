import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { DjTraits, DjTraitsMap } from '@/lib/djBrain';

const EMPTY: DjTraitsMap = new Map();

/** Tempo, key and riddim of every record DJ $huffle has analysed. Changes rarely. */
export function useDjTraits(): DjTraitsMap {
  const { data } = useQuery({
    queryKey: ['song-dj-traits'],
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      // song_dj_traits is newer than the generated types.
      const { data: rows, error } = await (supabase as unknown as {
        from: (t: string) => { select: (c: string) => Promise<{ data: unknown; error: unknown }> };
      })
        .from('song_dj_traits')
        .select('song_id,bpm,musical_key,riddim');
      if (error) throw error;
      const map = new Map<string, DjTraits>();
      for (const r of (rows as { song_id: string; bpm: number | null; musical_key: string | null; riddim: string | null }[]) ?? []) {
        map.set(String(r.song_id), { bpm: r.bpm == null ? null : Number(r.bpm), key: r.musical_key, riddim: r.riddim });
      }
      return map as DjTraitsMap;
    },
  });
  return data ?? EMPTY;
}

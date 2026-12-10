import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { ROOM_TIMELINE_KEY } from '@/hooks/useRoomTimeline';

/**
 * Next, for admins (IMan, 11 Dec 2026). Ends the record on air for everyone in the Room
 * and starts the next one. room_skip checks the admin role on the server; this button only
 * decides whether to show itself.
 */
export function RoomSkipButton() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!isAdmin) return null;

  const skip = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('room_skip' as never);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ROOM_TIMELINE_KEY });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The Room could not skip. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={skip}
      disabled={busy}
      aria-label="Next song for everyone in the Room"
      className="inline-flex min-h-10 items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/20 disabled:opacity-60"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipForward className="h-3.5 w-3.5" />}
      Next
    </button>
  );
}

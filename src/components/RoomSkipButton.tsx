import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, SkipBack, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { ROOM_TIMELINE_KEY } from '@/hooks/useRoomTimeline';

/** IMan's own account. room_rewind() holds the same id, and that is the check that counts. */
const IMAN_USER_ID = '0482bf5e-4b37-4367-a433-e213ef3cc50c';

/**
 * Next, for admins (IMan, 11 Dec 2026). Ends the record on air for everyone in the Room
 * and starts the next one. Rewind, for IMan alone (27 Dec 2026): the record starts again
 * for everyone, and a tap in its first seconds goes back to the one before. The server
 * checks who is asking; this only decides whether to show the buttons.
 */
export function RoomSkipButton() {
  const { isAdmin, user } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<'room_skip' | 'room_rewind' | null>(null);
  if (!isAdmin) return null;

  const press = (move: 'room_skip' | 'room_rewind') => async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(move);
    try {
      const { error } = await supabase.rpc(move as never);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ROOM_TIMELINE_KEY });
    } catch (err) {
      // Supabase errors are plain objects with a message, not Error instances.
      toast.error((err as { message?: string } | null)?.message || 'The Room could not do that. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const look =
    'inline-flex min-h-10 items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/20 disabled:opacity-60';

  return (
    <div className="flex shrink-0 items-center gap-1">
      {user?.id === IMAN_USER_ID && (
        <button
          type="button"
          onClick={press('room_rewind')}
          disabled={!!busy}
          aria-label="Rewind the song for everyone in the Room"
          className={look}
        >
          {busy === 'room_rewind' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipBack className="h-3.5 w-3.5" />}
          Rewind
        </button>
      )}
      <button
        type="button"
        onClick={press('room_skip')}
        disabled={!!busy}
        aria-label="Next song for everyone in the Room"
        className={look}
      >
        {busy === 'room_skip' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipForward className="h-3.5 w-3.5" />}
        Next
      </button>
    </div>
  );
}

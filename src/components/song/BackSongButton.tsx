import { useState } from 'react';
import { Coins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BuySheet } from '@/components/BuySheet';
import { useSongTokens } from '@/hooks/useSongTokens';
import { isNativeApp } from '@/lib/native';

/**
 * Back a song that has its own token. Shows nothing for a song without one, and nothing in the
 * store apps, where buying a coin is not allowed.
 */
export function BackSongButton({ song, className }: { song: { id: string; title: string; artist: string }; className?: string }) {
  const { data: tokens } = useSongTokens();
  const [open, setOpen] = useState(false);
  const token = tokens?.[String(song.id)];
  if (!token || isNativeApp()) return null;

  return (
    <>
      <Button type="button" variant="outline" className={className ?? 'min-h-11 rounded-full px-5'} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <Coins className="mr-1.5 h-4 w-4" /> Back this song
      </Button>
      {open && (
        <BuySheet
          open={open}
          onOpenChange={setOpen}
          coinAddress={token}
          what={`Back ${song.title}`}
          note={`You get this song's own token on Base. ${song.artist} earns from every trade.`}
          amounts={['0.0005', '0.002', '0.005']}
        />
      )}
    </>
  );
}

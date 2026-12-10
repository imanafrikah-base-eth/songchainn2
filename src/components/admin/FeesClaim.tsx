import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { formatEther } from 'viem';
import { claimFees, feesOwed } from '@/lib/clankerLaunch';

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/**
 * Fees waiting in Clanker's escrow for each owner wallet of a live SONGCHAINN token, with a
 * one-tap claim. The claim always pays the owner wallet itself, whoever presses it.
 */
export function FeesClaim({ owners }: { owners: { wallet: string; label: string }[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<Record<string, string>>({});
  const key = owners.map((o) => o.wallet).join(',');

  const { data, isLoading } = useQuery({
    queryKey: ['clanker-fees-owed', key],
    enabled: owners.length > 0,
    queryFn: async () => {
      const out: Record<string, bigint | null> = {};
      await Promise.all(owners.map(async (o) => {
        try { out[o.wallet] = await feesOwed(o.wallet); } catch { out[o.wallet] = null; }
      }));
      return out;
    },
  });

  const claim = async (wallet: string) => {
    setBusy(wallet);
    const res = await claimFees(wallet);
    setBusy(null);
    if ('error' in res) {
      toast.error(res.error);
      return;
    }
    setLastTx((m) => ({ ...m, [wallet]: res.txHash }));
    toast.success(`Fees sent to ${short(wallet)}`);
    qc.invalidateQueries({ queryKey: ['clanker-fees-owed'] });
  };

  if (owners.length === 0) return null;
  return (
    <section className="rounded-xl border border-border p-4 space-y-3">
      <div>
        <h3 className="font-medium text-foreground flex items-center gap-2"><Wallet className="h-4 w-4 text-primary" /> Fees to collect</h3>
        <p className="text-sm text-muted-foreground">
          Each owner's share of every trade waits at Clanker in ETH. Claiming sends it straight to that owner's wallet, whoever taps the button.
        </p>
      </div>
      {owners.map((o) => {
        const owed = data?.[o.wallet];
        const none = owed === 0n;
        return (
          <div key={o.wallet} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="text-foreground">{o.label} <span className="font-mono text-muted-foreground">{short(o.wallet)}</span></span>
            <span className="text-foreground">
              {isLoading ? '...' : owed == null ? 'could not read' : `${Number(formatEther(owed)).toFixed(6)} ETH`}
            </span>
            <button
              onClick={() => claim(o.wallet)}
              disabled={!!busy || isLoading || owed == null || none}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50"
            >
              {busy === o.wallet && <Loader2 className="h-4 w-4 animate-spin" />}
              {none ? 'Nothing yet' : 'Claim'}
            </button>
            {lastTx[o.wallet] && (
              <a className="inline-flex items-center gap-1 text-primary" href={`https://basescan.org/tx/${lastTx[o.wallet]}`} target="_blank" rel="noreferrer">
                claim tx <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        );
      })}
    </section>
  );
}

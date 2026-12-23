import { useEffect, type ReactNode } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useWalletOptions } from "@/hooks/useDiscoveredWallets";
import { COINBASE_SDK_RDNS, prefetchSdkWallets } from "@/lib/baseWallet";
import { regionalWallets } from "@/lib/regionalWallets";

interface WalletPickerProps {
  /** Called with the chosen wallet's rdns, or undefined for the default provider */
  onConnect: (walletRdns?: string) => void;
  busy: boolean;
  /** Button content while a connection is in flight (spinner + status text) */
  busyContent: ReactNode;
}

/**
 * Wallet chooser for sign-in. Lists every installed wallet announced via
 * EIP-6963 (MetaMask, Rainbow, Rabby, Phantom, ...), then MetaMask through its
 * SDK, so a phone browser with no extension still connects without leaving
 * SONGCHAINN. Below them, wallets that are common where the person lives.
 *
 * The Base app / Coinbase Wallet is left out of sign-in and sign-up on purpose
 * (founder, 23 Dec 2026). It still works for buying, in ConnectWalletModal.
 */
export function WalletPicker({ onConnect, busy, busyContent }: WalletPickerProps) {
  const options = useWalletOptions().filter((w) => !w.rdns.startsWith("com.coinbase"));

  // Warm the SDK modules while the list is on screen, so a tap connects at once.
  useEffect(() => {
    prefetchSdkWallets([COINBASE_SDK_RDNS]);
  }, []);

  if (busy) {
    return (
      <button
        disabled
        className="w-full h-14 flex items-center justify-center gap-2 rounded-2xl bg-[#0052FF] text-white font-semibold text-sm opacity-60 mb-3"
      >
        {busyContent}
      </button>
    );
  }

  const more = regionalWallets(options.map((w) => w.rdns));
  const mobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  const signInUrl = `${window.location.origin}/?auth=signin`;

  return (
    <div className="space-y-2 mb-3">
      <p className="text-xs text-muted-foreground text-center">Choose a wallet</p>
      {options.map((w) => (
        <button
          key={w.rdns}
          onClick={() => onConnect(w.rdns)}
          className="w-full h-14 flex items-center justify-between gap-3 px-4 rounded-2xl glass border border-border/60 text-foreground hover:bg-secondary/50 transition-colors press-effect"
        >
          <span className="flex items-center gap-3 min-w-0">
            <img src={w.icon} alt="" className="w-7 h-7 rounded-lg shrink-0" />
            <span className="min-w-0 text-left">
              <span className="block font-semibold text-sm truncate">{w.name}</span>
              {w.sdk && (
                <span className="block text-[11px] text-muted-foreground">Opens the wallet on this device and brings you back here</span>
              )}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
        </button>
      ))}
      {more.length > 0 && (
        <div className="pt-1">
          <p className="text-[11px] text-muted-foreground text-center mb-2">
            {mobile ? 'Or open $ongChainn inside another wallet' : 'Or install another wallet, then come back'}
          </p>
          <div className="flex gap-2">
            {more.map((w) => (
              <a
                key={w.id}
                href={mobile ? w.open(signInUrl) : w.download}
                target={mobile ? undefined : '_blank'}
                rel="noopener noreferrer"
                className="flex-1 min-w-0 h-11 inline-flex items-center justify-center gap-2 px-3 rounded-xl glass border border-border/60 text-foreground text-sm font-medium hover:bg-secondary/50 transition-colors press-effect"
              >
                <span className="truncate">{w.name}</span>
                <ExternalLink className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

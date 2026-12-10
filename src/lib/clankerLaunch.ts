/*
 * SONGCHAINN's own tokens on Clanker V5 (Base). IMan, 9 Dec 2026: the platform that pays
 * the artist the most. New songs stop being Zora coins.
 *
 * Clanker V5 charges a tax on every buy and sell. Clanker keeps 10% of the tax, at least
 * 0.5% and at most 1% of the trade (factory taxPolicy, 6 Nov 2026). What is left splits:
 *   holders  5%  native Clanker dividends (needs at least 10,000 tokens held)
 *   buyer    5%  the integrator share, to SONGCHAINN's buyer wallet, which buys half the
 *                artist's token and half $SONGCHAINN and sends both to the artist
 *   artist  90%  the creator slot (rewards omitted = one creator slot for tokenAdmin)
 * At a 2% tax that is: Clanker 0.5%, artist 1.35%, holders 0.075%, buyer 0.075% of a trade.
 *
 * The admin's wallet signs the launch; tokenAdmin is the ARTIST's wallet, so the artist
 * owns the creator slot and its fees from the first trade. Nothing here holds a key.
 */
import { createPublicClient, createWalletClient, custom, http, type Address } from 'viem';
import { base } from 'viem/chains';
import { BASE_CHAIN_ID, getWalletProvider, switchToBaseChain } from './baseWallet';
import { BASE_RPC_URL } from './baseRpc';

export type ChainTokenKind = 'platform' | 'artist' | 'song';

export const SONG_TAX_PERCENT = 2;
export const HOLDER_SHARE_PERCENT = 5;
export const BUYER_SHARE_PERCENT = 5;
/** Clanker's factory floor: dividends need at least 10,000 whole tokens held. */
export const DIVIDEND_MIN_HOLDING = 10_000n * 10n ** 18n;
/** Clanker's cut, as the factory set it on 6 Nov 2026. Read live before quoting to users. */
export const CLANKER_TAX_SHARE = 0.1;
export const CLANKER_MIN_TRADE_PERCENT = 0.5;
export const CLANKER_MAX_TRADE_PERCENT = 1;

const ADDR = /^0x[0-9a-fA-F]{40}$/;

export interface LaunchPlan {
  kind: ChainTokenKind;
  refId: string;
  artistId: string | null;
  name: string;
  symbol: string;
  image: string;
  description?: string;
  creatorWallet: string;
  buyerWallet: string | null;
  taxPercent: number;
}

export interface SplitOfTrade {
  clanker: number;
  artist: number;
  holders: number;
  buyer: number;
}

/** Percent of each trade that goes where, for the preview. */
export function splitOfTrade(plan: Pick<LaunchPlan, 'kind' | 'taxPercent' | 'buyerWallet'>): SplitOfTrade {
  const tax = plan.taxPercent;
  const clanker = Math.min(CLANKER_MAX_TRADE_PERCENT, Math.max(CLANKER_MIN_TRADE_PERCENT, tax * CLANKER_TAX_SHARE));
  const rest = Math.max(0, tax - clanker);
  const shares = plan.kind === 'platform' ? { holders: 0, buyer: 0 } : {
    holders: HOLDER_SHARE_PERCENT,
    buyer: plan.buyerWallet ? BUYER_SHARE_PERCENT : 0,
  };
  const round = (n: number) => Math.round(n * 10000) / 10000;
  return {
    clanker: round(clanker),
    holders: round((rest * shares.holders) / 100),
    buyer: round((rest * shares.buyer) / 100),
    artist: round((rest * (100 - shares.holders - shares.buyer)) / 100),
  };
}

/** Reasons the plan cannot launch. Empty = ready. */
export function planProblems(plan: LaunchPlan): string[] {
  const out: string[] = [];
  if (!plan.name.trim()) out.push('The token needs a name.');
  if (!/^[A-Z0-9]{2,16}$/.test(plan.symbol)) out.push('The ticker must be 2 to 16 capital letters or digits.');
  if (!ADDR.test(plan.creatorWallet)) out.push('The artist has no wallet on file to own the token.');
  if (!/^https:\/\//.test(plan.image)) out.push('The token needs an https picture.');
  if (!(plan.taxPercent >= 1 && plan.taxPercent <= 10)) out.push('The tax must be between 1% and 10%.');
  if (plan.kind !== 'platform' && !plan.buyerWallet) {
    out.push('Set the SONGCHAINN buyer wallet first, so the 5% buy for the artist is part of the launch.');
  }
  if (plan.buyerWallet && !ADDR.test(plan.buyerWallet)) out.push('The buyer wallet is not a valid address.');
  if (plan.buyerWallet && plan.buyerWallet.toLowerCase() === plan.creatorWallet.toLowerCase()) {
    out.push('The buyer wallet cannot be the artist\'s own wallet.');
  }
  return out;
}

/** The exact Clanker V5 input for a plan. Pure, so it can be shown and tested. */
export function clankerInput(plan: LaunchPlan) {
  const songLike = plan.kind !== 'platform';
  return {
    name: plan.name.trim(),
    symbol: plan.symbol,
    image: plan.image,
    tokenAdmin: plan.creatorWallet as Address,
    chainId: BASE_CHAIN_ID,
    buyFee: plan.taxPercent,
    sellFee: plan.taxPercent,
    metadata: plan.description ? { description: plan.description.slice(0, 500) } : undefined,
    context: { interface: 'SONGCHAINN', platform: 'songchainn.xyz', id: `${plan.kind}:${plan.refId}` },
    ...(songLike
      ? {
          dividends: { share: HOLDER_SHARE_PERCENT, minimumHolding: DIVIDEND_MIN_HOLDING },
          ...(plan.buyerWallet ? { integrator: { address: plan.buyerWallet as Address, share: BUYER_SHARE_PERCENT } } : {}),
        }
      : {}),
  };
}

export type LaunchOutcome =
  | { ok: true; txHash: string; token: string; poolId: string | null }
  | { ok: false; sent: false; error: string }
  | { ok: false; sent: true; txHash: string | null; error: string; failedOnChain: boolean };

function plain(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; shortMessage?: unknown } | null;
  if (e?.code === 4001 || e?.code === 'ACTION_REJECTED') return 'You cancelled the launch in your wallet. Nothing was sent.';
  const msg = String(e?.shortMessage ?? e?.message ?? err ?? 'Unknown error');
  return msg.length > 300 ? `${msg.slice(0, 300)}...` : msg;
}

/**
 * Sends the launch from the connected wallet. onSent fires with the tx hash the moment
 * the wallet broadcasts, so the caller can record it before waiting for the receipt.
 */
export async function launchToken(
  plan: LaunchPlan,
  onSent: (txHash: string) => Promise<void> | void,
): Promise<LaunchOutcome> {
  const problems = planProblems(plan);
  if (problems.length) return { ok: false, sent: false, error: problems.join(' ') };
  const provider = getWalletProvider();
  if (!provider) return { ok: false, sent: false, error: 'Connect a wallet first.' };

  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const account = accounts?.[0] as Address | undefined;
  if (!account) return { ok: false, sent: false, error: 'Your wallet shared no address.' };
  const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
  if (Number.parseInt(chainHex, 16) !== BASE_CHAIN_ID) {
    await switchToBaseChain(provider);
    const again = (await provider.request({ method: 'eth_chainId' })) as string;
    if (Number.parseInt(again, 16) !== BASE_CHAIN_ID) {
      return { ok: false, sent: false, error: 'Switch your wallet to Base and try again.' };
    }
  }

  const wallet = createWalletClient({ account, chain: base, transport: custom(provider) });
  const publicClient = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });
  // Loaded only when an admin launches, so the SDK never weighs on anyone else's page.
  const { Clanker, SEND_UNCERTAIN } = await import('clanker-sdk/v5');
  const clanker = new Clanker({ wallet, publicClient } as never);

  let res: Awaited<ReturnType<typeof clanker.deploy>>;
  try {
    res = await clanker.deploy(clankerInput(plan) as never);
  } catch (err) {
    return { ok: false, sent: false, error: plain(err) };
  }
  if (res.error) {
    const raw = (res.error as { data?: { rawName?: string } }).data?.rawName;
    if (raw === SEND_UNCERTAIN) {
      return {
        ok: false,
        sent: true,
        txHash: null,
        failedOnChain: false,
        error: 'The wallet may have sent the launch. Check its activity on Basescan before trying again.',
      };
    }
    return { ok: false, sent: false, error: plain(res.error) };
  }

  const txHash = String(res.txHash);
  await onSent(txHash);
  const done = await res.waitForTransaction();
  if ('error' in done && done.error) {
    // 'state' = it reverted on Base. Anything else means the SDK could not confirm, so the
    // token may exist: never treat that as safe to launch again.
    const failedOnChain = (done.error as { data?: { type?: string } }).data?.type === 'state';
    const error = failedOnChain
      ? `The launch failed on Base: ${plain(done.error)}`
      : 'Sent, but the result could not be confirmed. Check the transaction on Basescan before trying again.';
    return { ok: false, sent: true, txHash, error, failedOnChain };
  }
  const ok = done as { address: string; poolId?: string };
  return { ok: true, txHash, token: ok.address, poolId: ok.poolId ? String(ok.poolId) : null };
}

/*
 * Creator fees. Clanker V5 keeps every recipient's tax share in its fee escrow, one balance
 * per wallet and currency across all of that wallet's tokens, until someone claims it.
 * claimFor(recipient, currency) may be sent by ANY wallet and always pays the recipient, so
 * an admin can collect an artist's fees into the artist's own wallet and never touch them.
 */
const FEE_ESCROW: Address = '0x5dd237d1f716C65426CCd2FAe82B95109825FA61';
const NATIVE: Address = '0x0000000000000000000000000000000000000000';
const escrowAbi = [
  { type: 'function', name: 'owed', stateMutability: 'view', inputs: [{ name: 'recipient', type: 'address' }, { name: 'currency', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'claimFor', stateMutability: 'nonpayable', inputs: [{ name: 'recipient', type: 'address' }, { name: 'currency', type: 'address' }], outputs: [] },
] as const;

/** ETH fees waiting in the escrow for this wallet, in wei. */
export async function feesOwed(recipient: string): Promise<bigint> {
  const publicClient = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });
  // Cast: this repo's TS settings trip viem's generic inference on inline ABIs.
  return (await publicClient.readContract({ address: FEE_ESCROW, abi: escrowAbi, functionName: 'owed', args: [recipient as Address, NATIVE] } as never)) as bigint;
}

/** Sends the escrow's ETH balance to `recipient` from the connected wallet. Returns the tx hash. */
export async function claimFees(recipient: string): Promise<{ ok: true; txHash: string } | { ok: false; error: string }> {
  if (!ADDR.test(recipient)) return { ok: false, error: 'Not a wallet address.' };
  const provider = getWalletProvider();
  if (!provider) return { ok: false, error: 'Connect a wallet first.' };
  try {
    const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
    const account = accounts?.[0] as Address | undefined;
    if (!account) return { ok: false, error: 'Your wallet shared no address.' };
    const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
    if (Number.parseInt(chainHex, 16) !== BASE_CHAIN_ID) await switchToBaseChain(provider);
    const wallet = createWalletClient({ account, chain: base, transport: custom(provider) });
    const publicClient = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });
    const txHash = await wallet.writeContract({ address: FEE_ESCROW, abi: escrowAbi, functionName: 'claimFor', args: [recipient as Address, NATIVE], account, chain: base } as never);
    const r = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (r.status !== 'success') return { ok: false, error: 'The claim failed on Base. Nothing was paid.' };
    return { ok: true, txHash };
  } catch (err) {
    return { ok: false, error: plain(err) };
  }
}

// The SONGCHAINN buyer job. IMan, 9 Dec 2026: the platform that pays the artist the most.
//
// Every artist and song token SONGCHAINN launches on Clanker V5 names the buyer wallet
// (chain_token_settings.buyer_wallet) as its integrator, 5% of the tax after Clanker's cut.
// Each run:
//   1. reads the hook's IntegratorTaxCredited logs paid to the buyer wallet and records each
//      against the token whose pool earned it (chain_buyer_credits),
//   2. claims the escrow's ETH balance into the buyer wallet,
//   3. for each token that earned at least MIN_BUY and not yet spent: half buys the artist's
//      own token, half buys $SONGCHAINN, and the swap itself delivers both to the artist's
//      wallet (Uniswap v4 Universal Router, exact input, at least 97% of the quote).
// A token whose artist token or $SONGCHAINN is not live yet keeps its credit for a later run.
//
// Safety: nothing happens until CHAIN_BUYER_KEY is set AND its address is the buyer wallet
// saved in Admin > Tokens. A buy is recorded as pending BEFORE it is sent, and pending counts
// as spent, so a crash can never spend one credit twice. Only native-ETH pools are bought.
// Woken hourly by pg_cron, runs at most once per 5 minutes. Deploy with verify_jwt off.
//
//   POST {}  ->  { ok, skipped?, scanned, credits, claimed, buys: [...] }

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  http,
  keccak256,
  parseAbi,
  parseAbiItem,
  type Address,
  type Hex,
} from "npm:viem@2";
import { privateKeyToAccount } from "npm:viem@2/accounts";
import { base } from "npm:viem@2/chains";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Clanker V5 on Base (clanker-sdk 5.1.1 TAX_ADDRESSES[8453]).
const HOOK: Address = "0x5E320eA6278107968C119942E57d876c5F922AcC";
const ESCROW: Address = "0x5dd237d1f716C65426CCd2FAe82B95109825FA61";
// Uniswap v4 on Base.
const UNIVERSAL_ROUTER: Address = "0x6fF5693b99212Da76ad316178A184AB56D299b43";
const V4_QUOTER: Address = "0x0d5e0F971ED27FBfF6c2837bf31316121532048D";
const NATIVE: Address = "0x0000000000000000000000000000000000000000";

const MIN_CLAIM = 100_000_000_000_000n; // 0.0001 ETH: below this a claim costs more than it moves
const MIN_BUY = 200_000_000_000_000n; // 0.0002 ETH earned by one token before it is spent
const GAS_RESERVE = 300_000_000_000_000n; // 0.0003 ETH always kept for gas
const CHUNK = 2_000n; // blocks per log read
const MAX_CHUNKS = 25; // per run, so one run stays well inside the function's time
const FIRST_LOOKBACK = 50_000n; // ~28 hours, when a token is already live on the first run
const SLIPPAGE_BPS = 300n; // accept at least 97% of the quote
const TICK_SPACINGS = [200, 60, 100, 10, 1, 500, 1000];

const credited = parseAbiItem(
  "event IntegratorTaxCredited(bytes32 indexed poolId, address indexed recipient, address currency, uint256 amount)",
);
const escrowAbi = parseAbi([
  "function owed(address recipient, address currency) view returns (uint256)",
  "function claimFor(address recipient, address currency)",
]);
const routerAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const KEY_T = {
  type: "tuple",
  components: [
    { name: "currency0", type: "address" },
    { name: "currency1", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" },
    { name: "hooks", type: "address" },
  ],
} as const;
const quoterAbi = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "poolKey", ...KEY_T },
          { name: "zeroForOne", type: "bool" },
          { name: "exactAmount", type: "uint128" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
type TokenRow = {
  id: string;
  kind: "platform" | "artist" | "song";
  artist_id: string | null;
  symbol: string;
  token_address: string | null;
  pool_id: string | null;
  creator_wallet: string;
};

const lower = (s: string) => s.toLowerCase();

// The pool key of a native-ETH V5 pool, proven against the stored pool id. Null when the pool
// is not a native pool or no candidate tick spacing hashes to it.
export function nativePoolKey(token: Address, poolId: string, hook: Address = HOOK): PoolKey | null {
  for (const tickSpacing of TICK_SPACINGS) {
    const key: PoolKey = { currency0: NATIVE, currency1: token, fee: 0, tickSpacing, hooks: hook };
    const id = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    if (lower(id) === lower(poolId)) return key;
  }
  return null;
}

// Universal Router input: V4_SWAP of SWAP_EXACT_IN_SINGLE, SETTLE_ALL (ETH in), TAKE (all of
// the token, straight to the artist).
export function buyCalldata(key: PoolKey, amountIn: bigint, minOut: bigint, recipient: Address, deadline: bigint): Hex {
  const actions = encodePacked(["uint8", "uint8", "uint8"], [0x06, 0x0c, 0x0e]);
  const swap = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "poolKey", ...KEY_T },
          { name: "zeroForOne", type: "bool" },
          { name: "amountIn", type: "uint128" },
          { name: "amountOutMinimum", type: "uint128" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    [{ poolKey: key, zeroForOne: true, amountIn, amountOutMinimum: minOut, hookData: "0x" }],
  );
  const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [NATIVE, amountIn]);
  const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [key.currency1, recipient, 0n]);
  const input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, [swap, settle, take]]);
  return encodeFunctionData({ abi: routerAbi, functionName: "execute", args: ["0x10", [input], deadline] });
}

Deno.serve(async () => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const key = (Deno.env.get("CHAIN_BUYER_KEY") || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) return json({ ok: true, skipped: "CHAIN_BUYER_KEY is not set" });
  const account = privateKeyToAccount(key as Hex);

  const { data: settings } = await db.from("chain_token_settings").select("buyer_wallet").eq("id", 1).maybeSingle();
  const buyer = (settings?.buyer_wallet as string | null) ?? null;
  if (!buyer || lower(buyer) !== lower(account.address)) {
    return json({ ok: true, skipped: "the key is not the buyer wallet saved in Admin > Tokens" });
  }

  const { data: go, error: lockErr } = await db.rpc("chain_buyer_claim_run", { p_min_gap: "5 minutes" });
  if (lockErr) return json({ ok: false, error: lockErr.message }, 500);
  if (!go) return json({ ok: true, skipped: "ran less than 5 minutes ago" });

  const rpc = Deno.env.get("BASE_RPC_URL") || "https://mainnet.base.org";
  const pub = createPublicClient({ chain: base, transport: http(rpc) });
  const wallet = createWalletClient({ account, chain: base, transport: http(rpc) });

  try {
    const { data: rows, error: tokErr } = await db
      .from("chain_tokens")
      .select("id, kind, artist_id, symbol, token_address, pool_id, creator_wallet")
      .eq("status", "live");
    if (tokErr) throw tokErr;
    const tokens = (rows ?? []) as TokenRow[];
    const byPool = new Map(tokens.filter((t) => t.pool_id).map((t) => [lower(t.pool_id!), t]));

    // 1. Read new credits.
    const head = (await pub.getBlockNumber()) - 3n;
    const { data: state } = await db.from("chain_buyer_state").select("last_block").eq("id", 1).single();
    let from: bigint;
    if (state?.last_block == null) {
      const earning = tokens.some((t) => t.kind !== "platform");
      from = earning ? head - FIRST_LOOKBACK : head + 1n;
      if (!earning) await db.from("chain_buyer_state").update({ last_block: Number(head) }).eq("id", 1);
    } else {
      from = BigInt(state.last_block) + 1n;
    }
    let scanned = 0;
    let found = 0;
    for (let i = 0; i < MAX_CHUNKS && from <= head; i++) {
      const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
      const logs = await pub.getLogs({ address: HOOK, event: credited, args: { recipient: buyer as Address }, fromBlock: from, toBlock: to });
      const native = logs.filter((l) => lower(l.args.currency!) === NATIVE);
      if (native.length) {
        const { error } = await db.from("chain_buyer_credits").upsert(
          native.map((l) => ({
            tx_hash: l.transactionHash,
            log_index: l.logIndex,
            block_number: Number(l.blockNumber),
            pool_id: lower(l.args.poolId!),
            chain_token_id: byPool.get(lower(l.args.poolId!))?.id ?? null,
            amount_wei: l.args.amount!.toString(),
          })),
          { onConflict: "tx_hash,log_index", ignoreDuplicates: true },
        );
        if (error) throw error;
        found += native.length;
      }
      // Advance only after the chunk is stored, so a failed write is read again next run.
      await db.from("chain_buyer_state").update({ last_block: Number(to), updated_at: new Date().toISOString() }).eq("id", 1);
      scanned += Number(to - from + 1n);
      from = to + 1n;
    }

    // 2. Claim the escrow balance.
    let claimed: string | null = null;
    const owedOnChain = await pub.readContract({ address: ESCROW, abi: escrowAbi, functionName: "owed", args: [buyer as Address, NATIVE] });
    if (owedOnChain >= MIN_CLAIM) {
      const hash = await wallet.writeContract({ address: ESCROW, abi: escrowAbi, functionName: "claimFor", args: [buyer as Address, NATIVE] });
      const r = await pub.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`claim reverted: ${hash}`);
      claimed = owedOnChain.toString();
    }

    // 3. Spend what each token earned.
    const [{ data: cr }, { data: bu }] = await Promise.all([
      db.from("chain_buyer_credits").select("chain_token_id, amount_wei::text").not("chain_token_id", "is", null),
      db.from("chain_buyer_buys").select("chain_token_id, eth_wei::text, status").neq("status", "failed"),
    ]);
    const unspent = new Map<string, bigint>();
    for (const c of (cr ?? []) as { chain_token_id: string; amount_wei: string }[]) {
      unspent.set(c.chain_token_id, (unspent.get(c.chain_token_id) ?? 0n) + BigInt(c.amount_wei));
    }
    for (const b of (bu ?? []) as { chain_token_id: string; eth_wei: string }[]) {
      unspent.set(b.chain_token_id, (unspent.get(b.chain_token_id) ?? 0n) - BigInt(b.eth_wei));
    }

    const platform = tokens.find((t) => t.kind === "platform" && t.token_address && t.pool_id) ?? null;
    let spendable = (await pub.getBalance({ address: buyer as Address })) - GAS_RESERVE;
    const buys: Record<string, unknown>[] = [];

    for (const [tokenId, amount] of unspent) {
      if (amount < MIN_BUY) continue;
      const earner = tokens.find((t) => t.id === tokenId);
      if (!earner || !platform) continue;
      const artistToken = earner.kind === "artist"
        ? earner
        : tokens.find((t) => t.kind === "artist" && t.artist_id && t.artist_id === earner.artist_id && t.token_address && t.pool_id);
      if (!artistToken?.token_address || !artistToken.pool_id) continue; // keep it until the artist token is live
      const recipient = artistToken.creator_wallet as Address;
      if (amount > spendable) break;

      const halfArtist = amount / 2n;
      const halves: { half: "artist" | "platform"; t: TokenRow; eth: bigint }[] = [
        { half: "artist", t: artistToken, eth: halfArtist },
        { half: "platform", t: platform, eth: amount - halfArtist },
      ];
      for (const h of halves) {
        const poolKey = nativePoolKey(h.t.token_address as Address, h.t.pool_id!);
        if (!poolKey) {
          buys.push({ token: h.t.symbol, skipped: "not a native ETH pool" });
          continue;
        }
        const q = await pub.simulateContract({
          address: V4_QUOTER,
          abi: quoterAbi,
          functionName: "quoteExactInputSingle",
          args: [{ poolKey, zeroForOne: true, exactAmount: h.eth, hookData: "0x" }],
        });
        const minOut = (q.result[0] * (10_000n - SLIPPAGE_BPS)) / 10_000n;
        const { data: rec, error: recErr } = await db
          .from("chain_buyer_buys")
          .insert({
            chain_token_id: tokenId,
            half: h.half,
            buy_token: lower(h.t.token_address!),
            recipient: lower(recipient),
            eth_wei: h.eth.toString(),
            min_out: minOut.toString(),
          })
          .select("id")
          .single();
        if (recErr) throw recErr;
        let hash: Hex | null = null;
        try {
          const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
          hash = await wallet.sendTransaction({ to: UNIVERSAL_ROUTER, data: buyCalldata(poolKey, h.eth, minOut, recipient, deadline), value: h.eth });
          await db.from("chain_buyer_buys").update({ tx_hash: hash, updated_at: new Date().toISOString() }).eq("id", rec.id);
          const r = await pub.waitForTransactionReceipt({ hash });
          const ok = r.status === "success";
          await db
            .from("chain_buyer_buys")
            .update({ status: ok ? "done" : "failed", error: ok ? null : "reverted", updated_at: new Date().toISOString() })
            .eq("id", rec.id);
          buys.push({ token: h.t.symbol, half: h.half, eth: h.eth.toString(), to: recipient, tx: hash, ok });
          if (ok) spendable -= h.eth;
        } catch (err) {
          // It may have been sent: stay pending (counted as spent) for an admin to check.
          const msg = err instanceof Error ? err.message.slice(0, 500) : String(err);
          await db.from("chain_buyer_buys").update({ error: msg, updated_at: new Date().toISOString() }).eq("id", rec.id);
          buys.push({ token: h.t.symbol, half: h.half, tx: hash, error: msg });
          throw err;
        }
      }
    }

    return json({ ok: true, scanned, credits: found, claimed, buys });
  } catch (err) {
    console.error("[chain-buyer]", err);
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

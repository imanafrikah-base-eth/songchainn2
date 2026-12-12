/**
 * Buying a SONGCHAINN token (Clanker V5 on Base) from inside the app.
 *
 * These tokens trade in Uniswap v4 pools behind Clanker's hook, not on Zora, so the purchase
 * goes to Uniswap's own router from the buyer's wallet. SONGCHAINN takes nothing and holds
 * nothing. The same calls as supabase/functions/chain-buyer, proven against the live pools by
 * scripts/chain-launch/prove-buy.mjs.
 */
import { createPublicClient, encodeAbiParameters, encodeFunctionData, encodePacked, http, keccak256, parseAbi, parseEther, type Address, type Hex } from 'viem';
import { base } from 'viem/chains';
import { supabase } from '@/integrations/supabase/client';
import { BASE_RPC_URL } from '@/lib/baseRpc';

const HOOK: Address = '0x5E320eA6278107968C119942E57d876c5F922AcC';
const UNIVERSAL_ROUTER: Address = '0x6fF5693b99212Da76ad316178A184AB56D299b43';
const V4_QUOTER: Address = '0x0d5e0F971ED27FBfF6c2837bf31316121532048D';
const NATIVE: Address = '0x0000000000000000000000000000000000000000';
const TICK_SPACINGS = [200, 60, 100, 10, 1, 500, 1000];
/** The buyer gets at least 97% of what the sheet showed, or nothing is spent. */
const MIN_OUT_BPS = 9_700n;

const KEY_T = {
  type: 'tuple',
  components: [
    { name: 'currency0', type: 'address' },
    { name: 'currency1', type: 'address' },
    { name: 'fee', type: 'uint24' },
    { name: 'tickSpacing', type: 'int24' },
    { name: 'hooks', type: 'address' },
  ],
} as const;

const QUOTER_ABI = [{
  type: 'function',
  name: 'quoteExactInputSingle',
  stateMutability: 'nonpayable',
  inputs: [{
    name: 'params',
    type: 'tuple',
    components: [{ name: 'poolKey', ...KEY_T }, { name: 'zeroForOne', type: 'bool' }, { name: 'exactAmount', type: 'uint128' }, { name: 'hookData', type: 'bytes' }],
  }],
  outputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }],
}] as const;

export interface PoolKey { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }

/** The pool a token trades in, proven against the pool id saved at launch. */
export function poolKeyFor(token: string, poolId: string): PoolKey | null {
  for (const tickSpacing of TICK_SPACINGS) {
    const key: PoolKey = { currency0: NATIVE, currency1: token as Address, fee: 0, tickSpacing, hooks: HOOK };
    const id = keccak256(encodeAbiParameters([KEY_T], [key]));
    if (id.toLowerCase() === poolId.toLowerCase()) return key;
  }
  return null;
}

const known = new Map<string, PoolKey>();

/** The pool of a live SONGCHAINN token, or null when the address is some other coin. */
export async function chainPoolOf(token: string): Promise<PoolKey | null> {
  const address = token.toLowerCase();
  const hit = known.get(address);
  if (hit) return hit;
  const { data, error } = await supabase
    .from('chain_tokens' as never)
    .select('pool_id')
    .eq('token_address', address)
    .eq('status', 'live')
    .maybeSingle();
  if (error) throw new Error('network: could not read the token');
  const poolId = (data as { pool_id: string | null } | null)?.pool_id;
  const key = poolId ? poolKeyFor(address, poolId) : null;
  if (key) known.set(address, key);
  return key;
}

const client = () => createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });

/** Tokens a spend would buy right now, every fee already taken off. */
export async function quoteChainBuy(key: PoolKey, ethAmount: string): Promise<bigint> {
  // Cast: this repo's TS settings trip viem's generic inference on inline ABIs.
  const res = (await client().simulateContract({
    address: V4_QUOTER,
    abi: QUOTER_ABI,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey: key, zeroForOne: true, exactAmount: parseEther(ethAmount), hookData: '0x' }],
  } as never)) as unknown as { result: readonly [bigint, bigint] };
  return res.result[0];
}

/** The router call: swap ETH for the token and send all of it to the buyer. */
export function buyCall(key: PoolKey, amountIn: bigint, minOut: bigint, to: Address, deadline: bigint): Hex {
  const swap = encodeAbiParameters(
    [{ type: 'tuple', components: [{ name: 'poolKey', ...KEY_T }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }],
    [{ poolKey: key, zeroForOne: true, amountIn, amountOutMinimum: minOut, hookData: '0x' }],
  );
  const settle = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [NATIVE, amountIn]);
  const take = encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [key.currency1, to, 0n]);
  const input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [encodePacked(['uint8', 'uint8', 'uint8'], [0x06, 0x0c, 0x0e]), [swap, settle, take]]);
  return encodeFunctionData({
    abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']),
    functionName: 'execute',
    args: ['0x10', [input], deadline],
  });
}

/**
 * Buys from the connected wallet, which is already on Base. `send` is the wallet asking its
 * owner to approve. Throws before anything is spent when the trade would not go through.
 */
export async function buyChainToken(
  key: PoolKey,
  ethAmount: string,
  buyer: Address,
  send: (tx: { to: Address; data: Hex; value: bigint }) => Promise<Hex>,
): Promise<{ success: boolean; txHash: Hex; error?: string }> {
  const value = parseEther(ethAmount);
  const minOut = ((await quoteChainBuy(key, ethAmount)) * MIN_OUT_BPS) / 10_000n;
  const data = buyCall(key, value, minOut, buyer, BigInt(Math.floor(Date.now() / 1000) + 600));
  // A dry run first, so a trade that would fail is stopped before the wallet opens.
  await client().call({ account: buyer, to: UNIVERSAL_ROUTER, data, value });
  const txHash = await send({ to: UNIVERSAL_ROUTER, data, value });
  try {
    const receipt = await client().waitForTransactionReceipt({ hash: txHash, timeout: 90_000 });
    if (receipt.status === 'success') return { success: true, txHash };
    return { success: false, txHash, error: 'slippage: it did not go through on Base' };
  } catch {
    // Sent, but Base has not answered: never say it failed, or they would pay twice.
    return { success: false, txHash, error: 'network: sent, waiting for Base' };
  }
}

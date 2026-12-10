// Launches artist tokens on Clanker V5 from a server-side signer that only pays gas
// (IMan, 10 Dec 2026: IMan Afrikah, N3M3SIS and 7ROO7H first; everyone else tokenizes from
// their own account). Each artist's wallet (artist_wallets) is tokenAdmin and owns the
// creator share; 5% to holders of 10,000+ tokens; 5% to the SONGCHAINN buyer wallet, which
// buys half this token and half $SONGCHAINN for the artist. Same terms as Admin > Tokens
// (src/lib/clankerLaunch.ts). Records each in chain_tokens, sent first, then live.
//
//   node scripts/chain-launch/launch-artists.mjs <signer-json>            dry run
//   node scripts/chain-launch/launch-artists.mjs <signer-json> --send     launch
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { createPublicClient, createWalletClient, decodeEventLog, encodeFunctionData, formatEther, http, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { Clanker } from 'clanker-sdk/v5';

const ARTISTS = [
  { artistId: 'name:IMan Afrikah', name: 'IMan Afrikah', symbol: 'IMANAFRIKAH' },
  { artistId: 'name:N3M3SIS', name: 'N3M3SIS', symbol: 'N3M3SIS' },
  { artistId: 'name:7ROO7H', name: '7ROO7H', symbol: '7ROO7H' },
];

const [signerFile, flag] = process.argv.slice(2);
const send = flag === '--send';
const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^"|"$/g, '')]),
);
const db = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const account = privateKeyToAccount(JSON.parse(readFileSync(signerFile, 'utf8')).privateKey);
const rpc = 'https://base-rpc.publicnode.com';
const publicClient = createPublicClient({ chain: base, transport: http(rpc) });
const wallet = createWalletClient({ account, chain: base, transport: http(rpc) });
const clanker = new Clanker({ wallet, publicClient });
const launched = parseAbiItem('event Launched(address indexed token, bytes32 indexed poolId, address indexed originalCreator, address quoteToken, uint256 launchSupply, int24 tickSpacing)');

const { data: settings } = await db.from('chain_token_settings').select('buyer_wallet').eq('id', 1).single();
const buyer = settings.buyer_wallet;
console.log('signer', account.address, formatEther(await publicClient.getBalance({ address: account.address })), 'ETH; buyer', buyer);

for (const a of ARTISTS) {
  const { data: existing } = await db.from('chain_tokens').select('status, token_address').eq('kind', 'artist').eq('ref_id', a.artistId).maybeSingle();
  if (existing && existing.status !== 'failed') { console.log(a.name, 'already', existing.status, existing.token_address); continue; }
  const { data: w } = await db.from('artist_wallets').select('wallet_address').eq('artist_id', a.artistId).single();
  const { data: pic } = await db.from('songs').select('artist_image_url').eq('artist_name', a.name).like('artist_image_url', 'https://%').order('created_at', { ascending: false }).limit(1).single();
  const owner = w.wallet_address.toLowerCase();
  const token = {
    name: a.name,
    symbol: a.symbol,
    image: pic.artist_image_url,
    tokenAdmin: owner,
    chainId: 8453,
    buyFee: 2,
    sellFee: 2,
    context: { interface: 'SONGCHAINN', platform: 'songchainn.xyz', id: `artist:${a.artistId}` },
    dividends: { share: 5, minimumHolding: 10_000n * 10n ** 18n },
    integrator: { address: buyer, share: 5 },
  };
  const tx = await clanker.getDeployTransaction(token, { account: account.address });
  const data = encodeFunctionData({ abi: tx.abi, functionName: tx.functionName, args: tx.args });
  const gas = await publicClient.estimateGas({ account: account.address, to: tx.address, data, value: tx.value ?? 0n });
  console.log(a.name, a.symbol, 'owner', owner, 'gas', gas.toString());
  if (!send) continue;

  const block = await publicClient.getBlock();
  const maxPriorityFeePerGas = 1_000_000n;
  const maxFeePerGas = (block.baseFeePerGas * 3n) / 2n + maxPriorityFeePerGas;
  const hash = await wallet.sendTransaction({ to: tx.address, data, value: tx.value ?? 0n, gas: (gas * 12n) / 10n, maxFeePerGas, maxPriorityFeePerGas });
  const row = { kind: 'artist', ref_id: a.artistId, artist_id: a.artistId, name: a.name, symbol: a.symbol, tx_hash: hash, creator_wallet: owner, buy_tax: 2, sell_tax: 2, dividends_share: 5, integrator_wallet: buyer.toLowerCase(), integrator_share: 5, status: 'sent', error: null, token_address: null };
  await db.from('chain_tokens').upsert(row, { onConflict: 'kind,ref_id' });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  let out = null;
  for (const l of r.logs) { try { out = decodeEventLog({ abi: [launched], data: l.data, topics: l.topics }).args; } catch { /* other log */ } }
  if (r.status !== 'success' || !out) {
    await db.from('chain_tokens').update({ status: 'failed', error: 'launch reverted', updated_at: new Date().toISOString() }).eq('kind', 'artist').eq('ref_id', a.artistId);
    console.log(a.name, 'FAILED', hash);
    continue;
  }
  await db.from('chain_tokens').update({ token_address: out.token.toLowerCase(), pool_id: out.poolId, status: 'live', updated_at: new Date().toISOString() }).eq('kind', 'artist').eq('ref_id', a.artistId);
  console.log(a.name, 'LIVE', out.token, hash);
}

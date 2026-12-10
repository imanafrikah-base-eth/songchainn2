// Launches $SONGCHAINN on Clanker V5 from a server-side signer (IMan, 10 Dec 2026: "launch it
// without opening the app, record it too"). The signer only pays gas: tokenAdmin is IMan's
// wallet, so IMan owns the token and receives the creator share. Records chain_tokens.
//   node scripts/chain-launch/launch-songchainn.mjs <signer-json> [--send]
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, formatEther, decodeEventLog, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { Clanker } from 'clanker-sdk/v5';

const [signerFile, flag] = process.argv.slice(2);
const send = flag === '--send';
const { privateKey } = JSON.parse(readFileSync(signerFile, 'utf8'));
const account = privateKeyToAccount(privateKey);
const rpc = 'https://base-rpc.publicnode.com';
const publicClient = createPublicClient({ chain: base, transport: http(rpc) });
const wallet = createWalletClient({ account, chain: base, transport: http(rpc) });
const clanker = new Clanker({ wallet, publicClient });

const IMAN = '0xf73485a61856ab07ad57152151db3ab99df9a8ea';
const token = {
  name: 'SONGCHAINN',
  symbol: 'SONGCHAINN',
  image: 'https://songchainn.xyz/songchainn-logo.webp',
  tokenAdmin: IMAN,
  chainId: 8453,
  buyFee: 2,
  sellFee: 2,
  metadata: { description: 'The SONGCHAINN platform token.' },
  context: { interface: 'SONGCHAINN', platform: 'songchainn.xyz', id: 'platform:songchainn' },
};

const bal = await publicClient.getBalance({ address: account.address });
console.log('signer', account.address, formatEther(bal), 'ETH');
const tx = await clanker.getDeployTransaction(token, { account: account.address });
console.log('tx keys', Object.keys(tx)); const { encodeFunctionData } = await import('viem'); const data = tx.data ?? encodeFunctionData({ abi: tx.abi, functionName: tx.functionName, args: tx.args }); const gas = await publicClient.estimateGas({ account: account.address, to: tx.to ?? tx.address, data, value: tx.value ?? 0n }).catch((e) => { console.log('estimate failed:', e.shortMessage); return null; });
const price = await publicClient.getGasPrice();
if (gas) console.log('gas', gas.toString(), 'cost ~', formatEther((gas * price * 13n) / 10n), 'ETH (L2, +30%)');
const sim = await clanker.deploySimulate(token, { account: account.address });
console.log('simulate', sim.error ? 'FAILED ' + (sim.error.message || sim.error) : 'ok');
if (!send || sim.error) process.exit(0);

// Sent by hand with a tight fee cap: the signer holds very little ETH, and the wallet's default
// cap (2x base fee) asked for more than its balance although the real cost is far lower.
const pending = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
const latest = await publicClient.getTransactionCount({ address: account.address, blockTag: 'latest' });
if (pending !== latest) { console.log('a transaction is pending, not sending'); process.exit(1); }
const block = await publicClient.getBlock();
const maxPriorityFeePerGas = 1_000_000n; // 0.001 gwei
const maxFeePerGas = (block.baseFeePerGas * 3n) / 2n + maxPriorityFeePerGas;
const gasLimit = (gas * 12n) / 10n;
console.log('cap', formatEther(gasLimit * maxFeePerGas), 'ETH');
const hash = await wallet.sendTransaction({ to: tx.address, data, value: tx.value ?? 0n, gas: gasLimit, maxFeePerGas, maxPriorityFeePerGas });
const res = { txHash: hash };
console.log('sent', hash);
const r = await publicClient.waitForTransactionReceipt({ hash: res.txHash });
const launched = parseAbiItem('event Launched(address indexed token, bytes32 indexed poolId, address indexed originalCreator, address quoteToken, uint256 launchSupply, int24 tickSpacing)');
let out = null;
for (const l of r.logs) { try { const d = decodeEventLog({ abi: [launched], data: l.data, topics: l.topics }); out = d.args; } catch {} }
console.log(JSON.stringify({ status: r.status, tx: res.txHash, token: out?.token, poolId: out?.poolId }));

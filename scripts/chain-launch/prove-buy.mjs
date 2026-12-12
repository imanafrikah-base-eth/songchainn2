// Proves the in-app buy route for SONGCHAINN (Clanker V5) tokens without spending anything:
// quotes a buy, then simulates the exact router call from a pretend funded wallet.
//   node scripts/chain-launch/prove-buy.mjs
import { createPublicClient, encodeAbiParameters, encodeFunctionData, encodePacked, http, keccak256, parseAbi, parseEther, formatUnits } from 'viem';
import { base } from 'viem/chains';

const HOOK = '0x5E320eA6278107968C119942E57d876c5F922AcC';
const ROUTER = '0x6fF5693b99212Da76ad316178A184AB56D299b43';
const QUOTER = '0x0d5e0F971ED27FBfF6c2837bf31316121532048D';
const ZERO = '0x0000000000000000000000000000000000000000';
const BUYER = '0x00000000000000000000000000000000000beef1';
const K = { type: 'tuple', components: [['currency0', 'address'], ['currency1', 'address'], ['fee', 'uint24'], ['tickSpacing', 'int24'], ['hooks', 'address']].map(([name, type]) => ({ name, type })) };
const SWAP = { type: 'tuple', components: [{ ...K, name: 'poolKey' }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'min', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] };
const quoterAbi = [{ type: 'function', name: 'quoteExactInputSingle', stateMutability: 'nonpayable', inputs: [{ name: 'params', type: 'tuple', components: [{ ...K, name: 'poolKey' }, { name: 'zeroForOne', type: 'bool' }, { name: 'exactAmount', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }], outputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }] }];
const pub = createPublicClient({ chain: base, transport: http('https://mainnet.base.org') });
const TOKENS = [
  ['SONGCHAINN', '0x11b180baad67d7b649d2d3d4aceb3d3f2a2bcccc', '0x9d2cff75f87efbeccab9daae72599376075da3af4c9a9bc9239bb3a96947a610'],
  ['IMAN', '0x28a4032272ff87117c272d7c92caac1faf78cccc', '0xe5effa790ebbbd3077d3707439209039e366a0abe5a124d2227c6987301383bb'],
];
for (const [sym, token, pool] of TOKENS) {
  const key = [200, 60, 100, 10, 1, 500, 1000].map((tickSpacing) => ({ currency0: ZERO, currency1: token, fee: 0, tickSpacing, hooks: HOOK }))
    .find((k) => keccak256(encodeAbiParameters([K], [k])) === pool);
  if (!key) { console.log(sym, 'pool key not found'); continue; }
  for (const eth of ['0.0005', '0.002', '0.01']) {
    const amountIn = parseEther(eth);
    const q = await pub.simulateContract({ address: QUOTER, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [{ poolKey: key, zeroForOne: true, exactAmount: amountIn, hookData: '0x' }] });
    const out = q.result[0]; const min = (out * 9700n) / 10000n;
    const input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [encodePacked(['uint8', 'uint8', 'uint8'], [6, 12, 14]), [
      encodeAbiParameters([SWAP], [{ poolKey: key, zeroForOne: true, amountIn, min, hookData: '0x' }]),
      encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [ZERO, amountIn]),
      encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [token, BUYER, 0n])]]);
    const data = encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']), functionName: 'execute', args: ['0x10', [input], BigInt(Math.floor(Date.now() / 1000) + 600)] });
    const bal = encodeFunctionData({ abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [BUYER] });
    try {
      const { results } = await pub.simulateCalls({ account: BUYER, calls: [{ to: ROUTER, data, value: amountIn }, { to: token, data: bal }], stateOverrides: [{ address: BUYER, balance: parseEther('1') }] });
      console.log(sym, eth, 'ETH quote', formatUnits(out, 18), '| router', results[0].status, 'gas', String(results[0].gasUsed), '| received', results[1].data && formatUnits(BigInt(results[1].data), 18), results[0].error?.message?.slice(0, 200) ?? '');
    } catch (e) { console.log(sym, eth, 'quote', formatUnits(out, 18), 'simulate failed', e.message.slice(0, 300)); }
  }
}

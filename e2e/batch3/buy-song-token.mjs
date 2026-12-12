/**
 * A fan backs a song that has its own token, end to end, with a pretend wallet.
 * The song is told it has a token (the real $IMAN pool, so the price is real). The wallet is a
 * stub that records what it was asked to sign; nothing is ever broadcast.
 *   node e2e/batch3/buy-song-token.mjs <outDir> [base]     (QA_FILE or QA_SESSION)
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2];
const BASE = process.argv[3] ?? 'http://localhost:5173';
const { session } = JSON.parse(process.env.QA_SESSION || readFileSync(process.env.QA_FILE, 'utf8'));
const SONG = '5764fc65-cc53-416e-b426-98ee865a2461';
const TOKEN = '0x28a4032272ff87117c272d7c92caac1faf78cccc';
const POOL = '0xe5effa790ebbbd3077d3707439209039e366a0abe5a124d2227c6987301383bb';
const ROUTER = '0x6ff5693b99212da76ad316178a184ab56d299b43';
const WALLET = '0x1111111111111111111111111111111111111111';
const TX = `0x${'ab'.repeat(32)}`;

let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(({ s, wallet, tx }) => {
    localStorage.setItem('sc-lite-mode', 'on');
    localStorage.setItem('songchainn_needs_onboarding', '0');
    if (!localStorage.getItem('sb-wsjhbfmzbonxmxaaassu-auth-token')) localStorage.setItem('sb-wsjhbfmzbonxmxaaassu-auth-token', JSON.stringify(s));
    window.__sent = [];
    window.__refuse = false;
    window.ethereum = {
      on() {}, removeListener() {},
      request: async ({ method, params }) => {
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [wallet];
        if (method === 'eth_sendTransaction') {
          if (window.__refuse) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
          window.__sent.push(params[0]);
          return tx;
        }
        return null;
      },
    };
  }, { s: session, wallet: WALLET, tx: TX });
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(req.url());
    const name = url.pathname.split('/rest/v1/')[1];
    const one = (req.headers().accept ?? '').includes('vnd.pgrst.object');
    const reply = (rows) => route.fulfill({ status: 200, headers, body: JSON.stringify(one ? rows[0] ?? null : rows) });
    if (name === 'user_wallets') return reply([{ id: 'w1', address: WALLET, provider: 'metamask', label: null, is_active: true, created_at: '2026-12-01T00:00:00Z', last_used_at: null }]);
    if (name === 'chain_tokens') return reply(url.search.includes('pool_id') ? [{ pool_id: POOL }] : [{ ref_id: SONG, token_address: TOKEN }]);
    return route.continue();
  });
  // Base itself answers the price. Only the pretend wallet's balance, dry run and receipt are made up.
  await page.route('https://mainnet.base.org/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    const body = req.postDataJSON();
    const list = Array.isArray(body) ? body : [body];
    const fake = (c) => {
      if (c.method === 'eth_getBalance') return '0xde0b6b3a7640000';
      if (c.method === 'eth_call' && String(c.params?.[0]?.to).toLowerCase() === ROUTER) return '0x';
      if (c.method === 'eth_getTransactionReceipt') {
        return { status: '0x1', transactionHash: TX, blockNumber: '0x1', blockHash: TX, transactionIndex: '0x0', from: WALLET, to: ROUTER, logs: [], cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, type: '0x2', logsBloom: '0x' };
      }
      return undefined;
    };
    if (list.every((c) => fake(c) !== undefined)) {
      const out = list.map((c) => ({ jsonrpc: '2.0', id: c.id, result: fake(c) }));
      return route.fulfill({ status: 200, headers, body: JSON.stringify(Array.isArray(body) ? out : out[0]) });
    }
    return route.continue();
  });
  await page.route('**/functions/v1/payment-receipt', (route) => route.fulfill({ status: 200, headers, body: '{"ok":true}' }));

  await page.goto(`${BASE}/n3m3sis/smoke-signals`, { waitUntil: 'domcontentloaded' });
  const back = page.getByRole('button', { name: 'Back this song' }).first();
  await back.waitFor({ timeout: 60_000 });
  check('the song page offers Back this song', true);
  await back.click();
  const sheet = page.getByRole('dialog');
  await sheet.getByText(/You get about/).waitFor({ timeout: 30_000 });
  const text = await sheet.innerText();
  const tokens = Number((text.match(/You get about\s+([\d,]+)/)?.[1] ?? '0').replace(/,/g, ''));
  check('it shows what the money buys, from the live pool', tokens > 1000, String(tokens));
  check('it says this is support, not an investment', /not an investment/.test(text));
  check('no em dash', !text.includes('—'));
  await page.screenshot({ path: join(OUT, 'buy-desktop.png') });

  await page.evaluate(() => { window.__refuse = true; });
  await sheet.getByRole('button', { name: /^Buy for/ }).click();
  await sheet.getByText(/cancelled it in your wallet. Nothing was spent/).waitFor({ timeout: 30_000 });
  check('saying no in the wallet spends nothing and says so', (await page.evaluate(() => window.__sent.length)) === 0);

  await page.evaluate(() => { window.__refuse = false; });
  await sheet.getByRole('button', { name: /^Buy for/ }).click();
  await sheet.getByRole('heading', { name: 'It is yours' }).waitFor({ timeout: 45_000 });
  const sent = await page.evaluate(() => window.__sent);
  check('one transaction, to the Uniswap router, for the amount shown', sent.length === 1 && sent[0].to.toLowerCase() === ROUTER && BigInt(sent[0].value) === 2000000000000000n, JSON.stringify(sent.map((t) => [t.to, t.value])));
  check('the tokens go to the buyer', sent[0].data.includes(WALLET.slice(2)) && sent[0].data.toLowerCase().includes(TOKEN.slice(2)));
  await sheet.getByRole('button', { name: 'Close' }).first().click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1000);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('the song page fits a phone', over <= 0, `over by ${over}`);
  await back.click();
  await sheet.getByText(/You get about/).waitFor({ timeout: 30_000 });
  await page.screenshot({ path: join(OUT, 'buy-phone.png') });
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  failed += 1;
  console.log('FAIL  run stopped:', e.message.slice(0, 600));
  await page?.screenshot({ path: join(OUT, 'stopped-buy.png'), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

/**
 * The road from a song to a token: Studio for a new artist, Admin for the founder.
 * Every artist, wallet, song and role below is pretend, answered inside this browser, so no
 * test song reaches the live site and the test account holds no real rights.
 *   node e2e/batch3/artist-path.mjs <outDir> [base]     (QA_FILE or QA_SESSION)
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2];
const BASE = process.argv[3] ?? 'http://localhost:5173';
const { uid, session } = JSON.parse(process.env.QA_SESSION || readFileSync(process.env.QA_FILE, 'utf8'));
const ME = 'u-qa-artist';
const WALLET = '0x1111111111111111111111111111111111111111';
const COVER = 'https://www.songchainn.xyz/songchainn-logo.webp';
const song = (id, title, extra = {}) => ({
  id, title, artist_name: 'QA Artist', artist_id: ME, genre: 'Hip Hop', status: 'published', is_published: true, audio_url: 'https://example.com/a.mp3',
  cover_art_url: COVER, duration_seconds: 180, created_at: '2026-12-01T00:00:00Z', published_at: '2026-12-01T00:00:00Z', audition: null, distribution: 'app',
  onchain_requested_at: null, release_date: null, release_at: null, release_id: null, track_number: null, isrc: null, explicit: false, storage_key: null, file_bytes: 1, ...extra,
});
const state = { payout: null, songs: [song('qa-1', 'QA First Song')], confirmed: null, patched: null, wroteTokens: false };

let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript((s) => {
    localStorage.setItem('sc-lite-mode', 'on');
    localStorage.setItem('songchainn_needs_onboarding', '0');
    if (!localStorage.getItem('sb-wsjhbfmzbonxmxaaassu-auth-token')) localStorage.setItem('sb-wsjhbfmzbonxmxaaassu-auth-token', JSON.stringify(s));
  }, session);
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(req.url());
    const name = url.pathname.split('/rest/v1/')[1];
    const one = (req.headers().accept ?? '').includes('vnd.pgrst.object');
    const reply = (rows) => route.fulfill({ status: 200, headers, body: JSON.stringify(one ? rows[0] ?? null : rows) });
    if (name === 'user_roles') return reply([{ role: 'admin', user_id: uid }]);
    if (name === 'artist_accounts' && url.search.includes(uid)) return reply([{ artist_id: ME, user_id: uid, is_verified: false, profile_theme: null }]);
    if (name === 'user_wallets') return reply([{ id: 'w1', address: WALLET, provider: 'metamask', label: null, is_active: true, created_at: '2026-12-01T00:00:00Z', last_used_at: null }]);
    if (name === 'artist_wallets') return reply(state.payout ? [state.payout] : []);
    if (name === 'chain_tokens') { if (req.method() !== 'GET') state.wroteTokens = true; return reply([]); }
    if (name === 'artist_coins') return reply([]);
    if (name === 'rpc/request_my_artist_coin') {
      state.coinAsked = true;
      state.payout = { ...state.payout, coin_requested_at: new Date().toISOString() };
      return reply(['asked']);
    }
    if (name === 'chain_token_settings') return reply([{ buyer_wallet: '0x2222222222222222222222222222222222222222' }]);
    if (name === 'song_coins') return reply([]);
    if (name === 'rpc/artist_verification_standing') return reply([{ artist_id: ME, is_verified: false, songs_live: 1, needed: 10, request_status: null, requested_at: null }]);
    if (name === 'rpc/confirm_my_payout_wallet') {
      state.confirmed = req.postDataJSON()?.p_address;
      state.payout = { artist_id: 'name:QA Artist', artist_name: 'QA Artist', wallet_address: WALLET, owner_artist_id: ME, confirmed_at: new Date().toISOString() };
      return reply([state.payout]);
    }
    if (name === 'songs' && (url.search.includes(uid) || url.search.includes('onchain_requested_at') || req.method() === 'PATCH')) {
      if (req.method() === 'PATCH') { state.patched = req.postDataJSON(); Object.assign(state.songs[0], state.patched); return route.fulfill({ status: 204, headers }); }
      return reply(state.songs);
    }
    return route.continue();
  });

  await page.goto(`${BASE}/studio`, { waitUntil: 'domcontentloaded' });
  const path = page.locator('#artist-path');
  await path.waitFor({ timeout: 60_000 });
  const payMe = page.getByRole('button', { name: 'Pay me at this wallet' });
  await payMe.waitFor({ timeout: 30_000 });
  check('the whole address is shown before confirming', (await path.innerText()).includes(WALLET));

  await page.getByRole('button', { name: 'Take it onchain' }).first().click();
  await page.waitForTimeout(800);
  check('no token request without a payout wallet', state.patched === null);

  await payMe.click();
  await path.getByText('You get paid at').waitFor({ timeout: 15_000 });
  check('confirming sends the wallet shown', state.confirmed === WALLET, String(state.confirmed));

  await page.getByRole('button', { name: 'Take it onchain' }).first().click();
  await page.getByText('Waiting for launch').first().waitFor({ timeout: 15_000 });
  check('the request is recorded', state.patched?.distribution === 'onchain');
  check('the road says it is with the founder', /Your request is with the founder/.test(await path.innerText()));
  check('the way into WaveWarz Africa is there', (await path.getByRole('link', { name: /Enter WaveWarz Africa/ }).getAttribute('href')) === '/wavewarz-africa');
  await path.getByRole('button', { name: 'Ask for my artist coin' }).click();
  check('it warns there is only ever one artist coin', /One artist has one artist coin, for good/.test(await path.innerText()) && !state.coinAsked);
  await path.screenshot({ path: join(OUT, 'coin-warning.png') });
  await path.getByRole('button', { name: 'I understand, ask for it' }).click();
  await path.getByText('Take the request back').waitFor({ timeout: 15_000 });
  check('asking for the coin is recorded', state.coinAsked === true);
  check('no em dash on the road', !(await path.innerText()).includes('—'));
  await path.screenshot({ path: join(OUT, 'road-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1000);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('Studio fits a phone', over <= 0, `over by ${over}`);
  await path.screenshot({ path: join(OUT, 'road-phone.png') });

  await page.setViewportSize({ width: 1280, height: 900 });
  state.songs.push(song('qa-2', 'No Payee', { artist_id: 'u-other', artist_name: 'Other', distribution: 'onchain', onchain_requested_at: '2026-12-02T00:00:00Z' }));
  await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Tokens', exact: true }).click({ timeout: 60_000 });
  await page.getByText('Asked for a song token (2)').waitFor({ timeout: 30_000 });
  check('the old coin queue is gone', (await page.getByRole('button', { name: 'Coin queue' }).count()) === 0);
  const row = (t) => page.locator('li', { hasText: t });
  check('a request without a payout wallet cannot be reviewed', await row('No Payee').getByRole('button', { name: 'Review' }).isDisabled());
  check('the coin request is with the founder', await page.getByText('Asked for their artist coin (1)').isVisible());
  await row('QA First Song').getByRole('button', { name: 'Review' }).click();
  const form = page.locator('#token-launch');
  const values = await form.locator('input').evaluateAll((els) => els.map((e) => e.value));
  check('Review fills in the launch', values.includes('QA First Song') && values.includes('QAFIRSTSONG') && values.includes(COVER) && values.includes(WALLET), JSON.stringify(values));
  check('it is ready to sign and nothing was launched', (await form.getByRole('button', { name: /^Launch QAFIRSTSONG/ }).isEnabled()) && !state.wroteTokens);
  await form.screenshot({ path: join(OUT, 'admin-review.png') });
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  failed += 1;
  console.log('FAIL  run stopped:', e.message.slice(0, 600));
  await page?.screenshot({ path: join(OUT, 'stopped.png'), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

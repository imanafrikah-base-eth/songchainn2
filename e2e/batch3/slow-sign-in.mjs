/**
 * A finished artist on a slow line must never be sent back to onboarding, and
 * signing in by email must keep the artist an artist. Every answer is pretend
 * and given inside this browser; no live account is touched.
 *   node e2e/batch3/slow-sign-in.mjs [base]
 */
import { chromium } from '@playwright/test';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const uid = '00000000-0000-4000-8000-00000000a771';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const user = { id: uid, aud: 'authenticated', role: 'authenticated', email: 'qa@artists.songchainn.com', user_metadata: {}, app_metadata: {}, created_at: '2026-03-21T00:00:00Z' };
const session = { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, exp, role: 'authenticated', aud: 'authenticated' })}.qa`, refresh_token: 'qa', token_type: 'bearer', expires_in: 3600, expires_at: exp, user };
const profile = { id: uid, user_id: uid, display_name: 'QA ARTIST', profile_name: 'QA ARTIST', onboarding_completed: true, is_public: true, social_links: [] };
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
const asks = (page) => page.getByText('What should we call you?').isVisible().catch(() => false);

let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });

async function open({ signedIn = true, flag = '0', onProfile }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(([s, f]) => {
    localStorage.setItem('sc-lite-mode', 'on');
    localStorage.setItem('songchainn_needs_onboarding', f);
    if (s) localStorage.setItem('sb-wsjhbfmzbonxmxaaassu-auth-token', JSON.stringify(s));
  }, [signedIn ? session : null, flag]);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  page error:', e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && /TypeError|boundary/i.test(m.text())) console.log('  console:', m.text().slice(0, 300)); });
  let reads = 0;
  await page.route('**/*.supabase.co/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(req.url());
    const one = (req.headers().accept ?? '').includes('vnd.pgrst.object');
    const reply = (rows) => route.fulfill({ status: 200, headers, body: JSON.stringify(one ? rows[0] ?? null : rows) }).catch(() => {});
    if (url.pathname.endsWith('/auth/v1/token')) return route.fulfill({ status: 200, headers, body: JSON.stringify(session) });
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({ status: 200, headers, body: JSON.stringify(user) });
    if (url.pathname.endsWith('/audience_profiles') && req.method() === 'GET' && url.searchParams.get('user_id') === `eq.${uid}` && url.searchParams.get('select') === '*') {
      reads += 1;
      return onProfile(reads, reply, () => route.fulfill({ status: 500, headers, body: '{"message":"down"}' }).catch(() => {}));
    }
    if (url.pathname.endsWith('/artist_accounts') && url.search.includes(uid)) return reply([{ artist_id: 'u-qa', user_id: uid, is_verified: true }]);
    // An empty stats row crashes the board; the real one is never empty.
    if (url.pathname.endsWith('/rpc/artist_activity')) return route.fulfill({ status: 500, headers, body: '{"message":"not in this test"}' });
    if (url.pathname.includes('/rest/v1/')) return reply([]);
    return route.fulfill({ status: 200, headers, body: '{}' });
  });
  return { context, page, reads: () => reads };
}

/** Look every half second; true if onboarding was ever on screen. */
async function everAsked(page, ms, settled = () => false) {
  const end = Date.now() + ms;
  let stop = end;
  while (Date.now() < Math.min(end, stop)) {
    if (await asks(page)) return true;
    if (stop === end && settled()) stop = Date.now() + 4000;
    await page.waitForTimeout(400);
  }
  return false;
}

try {
  const slow = async () => {
    let answered = false;
    const t = await open({ flag: '1', onProfile: async (_n, reply) => { await new Promise((r) => setTimeout(r, 10000)); await reply([profile]); answered = true; } });
    await t.page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    const asked = await everAsked(t.page, 45000, () => answered);
    check('slow line (10 s): finished artist is not sent to onboarding', !asked && t.reads() > 0, `reads=${t.reads()}`);
    const saved = await t.page.evaluate((id) => Object.values(localStorage).some((v) => v.includes(id) && v.includes('QA ARTIST')), uid);
    check('slow line: the late profile is used, not thrown away', saved);
    await t.context.close();
  };
  const erroring = async () => {
    const t = await open({ onProfile: (n, reply, fail) => (n < 3 ? fail() : reply([profile])) });
    await t.page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    const asked = await everAsked(t.page, 45000, () => t.reads() >= 3);
    check('server error twice: not sent to onboarding, and it asks again', !asked && t.reads() >= 3, `reads=${t.reads()}`);
    await t.context.close();
  };
  const newcomer = async () => {
    const t = await open({ onProfile: (_n, reply) => reply([]) });
    await t.page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    check('someone truly new still gets onboarding', await everAsked(t.page, 40000));
    await t.context.close();
  };
  await newcomer(); // warms the page once
  await Promise.all([slow(), erroring()]);
  {
    const t = await open({ signedIn: false, onProfile: (_n, reply) => reply([profile]) });
    await t.page.goto(`${BASE}/?auth=signin`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    const email = t.page.locator('input[type=email]').first();
    if (!(await email.waitFor({ timeout: 30000 }).then(() => true, () => false))) {
      console.log((await t.page.locator('button').allInnerTexts()).join(' | '));
      throw new Error('no email field');
    }
    await email.fill('qa@artists.songchainn.com');
    await t.page.locator('input[type=password]').first().fill('qa-password-1');
    await t.page.locator('input[type=password]').first().press('Enter');
    await t.page.waitForTimeout(5000);
    await t.page.evaluate(() => { history.pushState({}, '', '/studio'); dispatchEvent(new PopStateEvent('popstate')); });
    await t.page.waitForTimeout(5000);
    const text = await t.page.locator('body').innerText();
    check('email sign-in: the artist gets the Studio', t.page.url().endsWith('/studio') && !/for artist accounts|Something went wrong/i.test(text) && !(await asks(t.page)), text.slice(0, 160).replace(/\s+/g, ' '));
    await t.context.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

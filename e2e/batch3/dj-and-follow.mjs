/**
 * The follow button with a stale list, and DJ $huffle's mixes under a person's taps.
 * One browser, sound off, light mode on. The account comes from qa-account.mjs (QA_FILE or QA_SESSION).
 *   node e2e/batch3/dj-and-follow.mjs <outDir> [base]
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2];
const BASE = process.argv[3] ?? 'http://localhost:5173';
const { uid, session } = JSON.parse(process.env.QA_SESSION || readFileSync(process.env.QA_FILE, 'utf8'));
const ARTIST = '11';
const ANON = process.env.VITE_SUPABASE_ANON_KEY || (readFileSync('.env.local', 'utf8').match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m)?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
const asMe = (path, method = 'GET', body) =>
  fetch(`https://wsjhbfmzbonxmxaaassu.supabase.co${path}`, { method, headers: { apikey: ANON, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });

let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

let shown = null;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await context.addInitScript((s) => {
    if (!localStorage.getItem('sb-wsjhbfmzbonxmxaaassu-auth-token')) localStorage.setItem('sb-wsjhbfmzbonxmxaaassu-auth-token', JSON.stringify(s));
    localStorage.setItem('songchainn_needs_onboarding', '0');
    localStorage.setItem('sc-lite-mode', 'on');
    const Real = window.Audio;
    window.__audios = [];
    window.Audio = function (src) { const a = new Real(src); window.__audios.push(a); return a; };
    window.Audio.prototype = Real.prototype;
  }, session);
  const page = await context.newPage();
  shown = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  if (process.argv[4] !== 'dj') {
  // Follow: the row appears behind the page's back, then the button is tapped.
  await page.goto(`${BASE}/artist/${ARTIST}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const follow = page.getByRole('button', { name: /^follow$/i }).first();
  await follow.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(4000);
  const seeded = await asMe('/rest/v1/liked_artists', 'POST', { user_id: uid, artist_id: ARTIST });
  check('stale follow row planted', seeded.ok, String(seeded.status));
  await follow.click();
  await page.waitForTimeout(3500);
  const text = await page.locator('body').innerText();
  check('tapping Follow when already following is not an error', !/Could not update artist follow/i.test(text) && /Artist followed|Following/i.test(text));
  await page.getByRole('button', { name: /^following$/i }).first().click();
  await page.waitForTimeout(3000);
  const left = await (await asMe(`/rest/v1/liked_artists?user_id=eq.${uid}&select=artist_id`)).json();
  check('unfollow really removes it', Array.isArray(left) && left.length === 0, JSON.stringify(left));

  }

  // DJ $huffle
  await page.goto(`${BASE}/dj-shuffle`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const start = page.getByRole('button', { name: /start/i }).first();
  await start.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(6000);
  await start.click();
  const playing = () => page.evaluate(() => window.__audios.filter((a) => !a.paused && a.src && !a.muted).map((a) => ({ t: a.currentTime, d: a.duration, v: a.volume, src: a.src.slice(-30) })));
  const until = async (fn, ms) => { const end = Date.now() + ms; for (;;) { const p = await playing(); if (fn(p)) return p; if (Date.now() > end) return null; await page.waitForTimeout(150); } };
  const one = await until((p) => p.length === 1 && p[0].t > 1 && p[0].d > 30, 60_000);
  check('the set starts', !!one);
  await page.screenshot({ path: join(OUT, 'dj-desktop.png') });

  const toEnd = (s) => page.evaluate((left) => { const a = window.__audios.find((x) => !x.paused && x.src && !x.muted); a.currentTime = a.duration - left; }, s);
  // Really mixing: both records running. A cut is over too fast to catch, so the change itself counts.
  const mixing = (from) => until((p) => (p.length === 2 && p.every((a) => a.t > 0.3)) || (p.length === 1 && p[0].src !== from && p[0].t > 0.3), 45_000);

  let before = (await playing())[0].src;
  await toEnd(14);
  check('a planned mix overlaps two records', !!(await mixing(before)));
  const after = await until((p) => p.length === 1 && p[0].src !== before && p[0].v > 0.05, 40_000);
  check('the new record is left playing alone at volume', !!after, JSON.stringify(after));

  // Chain again: auto-advance must survive the move before it, whatever it was.
  before = (await playing())[0].src;
  await toEnd(14);
  await mixing(before);
  const trace = async (label, secs) => {
    for (let i = 0; i < secs; i += 1) {
      const line = await page.evaluate(() => window.__audios.filter((a) => a.src && /mp3|wav|m4a|flac/i.test(a.src)).map((a) => `${a.paused ? 'II' : '>'}${a.ended ? 'E' : ''} ${a.src.split('/').pop().slice(0, 18)} ${a.currentTime.toFixed(1)}/${(a.duration || 0).toFixed(0)} v${a.volume.toFixed(2)} r${a.readyState}`).join('  |  '));
      console.log(`   ${label} ${i}s  ${line}`);
      await page.waitForTimeout(1000);
    }
  };
  const tapNext = page.getByRole('button', { name: 'Next track' }).first();
  const mid = await playing();
  await trace('before next', 1);
  await tapNext.click();
  await trace('after next', 8);
  const skipped = await until((p) => p.length >= 1 && p.every((a) => !mid.some((m) => m.src === a.src)), 45_000);
  check('Next in the middle of a mix moves on', !!skipped, JSON.stringify(skipped));

  await until((p) => p.length === 1 && p[0].t > 1, 45_000);
  before = (await playing())[0].src;
  await toEnd(14);
  await mixing(before);
  await trace('before pause', 1);
  await page.getByRole('button', { name: 'Pause' }).first().click();
  await trace('after pause', 6);
  check('Pause in the middle of a mix stays paused', (await playing()).length === 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('nothing runs off a phone screen', over <= 0, `over by ${over}`);
  await page.screenshot({ path: join(OUT, 'dj-phone.png'), fullPage: true });
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  failed += 1;
  console.log('FAIL  run stopped:', e.message.slice(0, 500));
  await shown?.screenshot({ path: join(OUT, 'stopped.png') }).catch(() => undefined);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

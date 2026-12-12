/** Makes or removes the throwaway account for a test that runs on another computer.
 *    node e2e/batch3/qa-account.mjs make <file>     writes { uid, session }
 *    node e2e/batch3/qa-account.mjs remove <file>
 *  Only the one hour session leaves this PC, never the service key. */
import { readFileSync, writeFileSync } from 'node:fs';
const [, , op, file] = process.argv;
const key = (readFileSync('.env.local', 'utf8').match(/^SUPABASE_SERVICE_ROLE_KEY=(.*)$/m)?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
const call = (path, method, body) => fetch(`https://wsjhbfmzbonxmxaaassu.supabase.co${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
if (op === 'make') {
  const run = Date.now().toString(36);
  const email = `qa-b3-${run}@songchainn.test`;
  const password = `Qa-${run}-pass!9`;
  const user = await (await call('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true })).json();
  if (!user.id) throw new Error(JSON.stringify(user).slice(0, 200));
  const now = new Date().toISOString();
  const p = await call(`/rest/v1/audience_profiles?user_id=eq.${user.id}`, 'PATCH', { display_name: `QA ${run}`, profile_name: `QA ${run}`, username: `qa${run}`, onboarding_completed: true, is_public: false, date_of_birth: '1990-05-05', age_confirmed_at: now, terms_accepted_at: now });
  const session = await (await call('/auth/v1/token?grant_type=password', 'POST', { email, password })).json();
  writeFileSync(file, JSON.stringify({ uid: user.id, session }));
  console.log('made', user.id, 'profile', p.status, 'session', Boolean(session.access_token));
} else {
  const { uid } = JSON.parse(readFileSync(file, 'utf8'));
  await call(`/rest/v1/social_posts?user_id=eq.${uid}`, 'DELETE');
  console.log('removed', uid, (await call(`/auth/v1/admin/users/${uid}`, 'DELETE')).status);
}

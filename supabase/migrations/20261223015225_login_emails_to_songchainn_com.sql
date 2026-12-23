-- songchainn.xyz was let go on 23 Dec 2026. Whoever owns a domain receives its
-- mail, so logins we generated on it moved to songchainn.com. The user ids did
-- not change. login_domain_move keeps the old address of each one.
-- Deployed together with wallet-auth, farcaster-auth and facebook-auth, which
-- build the same addresses.
create table public.login_domain_move (
  user_id uuid primary key,
  old_email text not null,
  new_email text not null,
  moved_at timestamptz not null default now()
);
alter table public.login_domain_move enable row level security;
revoke all on public.login_domain_move from public, anon, authenticated;

insert into public.login_domain_move (user_id, old_email, new_email)
select id, email, regexp_replace(email, 'songchainn\.xyz$', 'songchainn.com', 'i')
from auth.users where email ~* '@([a-z]+\.)?songchainn\.xyz$';

update auth.users u set
  email = m.new_email,
  raw_user_meta_data = case when u.raw_user_meta_data->>'email' = m.old_email
    then jsonb_set(u.raw_user_meta_data, '{email}', to_jsonb(m.new_email)) else u.raw_user_meta_data end,
  updated_at = now()
from public.login_domain_move m where m.user_id = u.id;

update auth.identities i set
  identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(m.new_email)),
  updated_at = now()
from public.login_domain_move m
where m.user_id = i.user_id and i.provider = 'email' and i.identity_data->>'email' = m.old_email;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.is_real_name'::regproc);
  execute replace(d, '<> ''artists.songchainn.xyz''', 'not in (''artists.songchainn.com'', ''artists.songchainn.xyz'')');
  d := pg_get_functiondef('public.my_duplicate_accounts'::regproc);
  execute replace(d, 'songchainn.xyz', 'songchainn.com');
  d := pg_get_functiondef('public.queue_suggestion_email'::regproc);
  execute replace(d, 'wavewarzafrica@songchainn.xyz', 'songchaindao@gmail.com');
end $$;

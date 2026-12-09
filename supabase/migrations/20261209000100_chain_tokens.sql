-- SONGCHAINN's own tokens on Clanker V5 (Base), launched from /admin, signed by an admin's wallet.
--
-- IMan, 9 Dec 2026: SONGCHAINN pays the artist the most. New songs stop being Zora coins.
--   platform  $SONGCHAINN                        one row, ref_id 'songchainn'
--   artist    one token per artist               ref_id = artist_id
--   song      one token per song                 ref_id = song id
-- Song tokens: 2% buy and sell tax. Clanker keeps 0.5% of the trade; the rest splits
-- artist 90% (creator slot), holders 5% (native Clanker dividends) and 5% to the
-- SONGCHAINN buyer wallet (the integrator share), which buys half the artist's token and
-- half $SONGCHAINN and sends both to the artist.

create table if not exists public.chain_tokens (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('platform', 'artist', 'song')),
  ref_id text not null,
  artist_id text,
  name text not null,
  symbol text not null,
  token_address text check (token_address is null or token_address ~* '^0x[0-9a-f]{40}$'),
  pool_id text,
  tx_hash text check (tx_hash is null or tx_hash ~* '^0x[0-9a-f]{64}$'),
  creator_wallet text not null check (creator_wallet ~* '^0x[0-9a-f]{40}$'),
  buy_tax numeric not null,
  sell_tax numeric not null,
  dividends_share numeric not null default 0,
  integrator_wallet text check (integrator_wallet is null or integrator_wallet ~* '^0x[0-9a-f]{40}$'),
  integrator_share numeric not null default 0,
  status text not null default 'sent' check (status in ('sent', 'live', 'failed')),
  error text,
  launched_by uuid references auth.users(id) on delete set null,
  launched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, ref_id)
);

create index if not exists chain_tokens_artist_idx on public.chain_tokens (artist_id);

alter table public.chain_tokens enable row level security;

drop policy if exists "chain tokens are public" on public.chain_tokens;
create policy "chain tokens are public" on public.chain_tokens
  for select using (true);

drop policy if exists "admins record chain tokens" on public.chain_tokens;
create policy "admins record chain tokens" on public.chain_tokens
  for all
  using (public.has_role((select auth.uid()), 'admin'::public.app_role))
  with check (public.has_role((select auth.uid()), 'admin'::public.app_role));

grant select on public.chain_tokens to anon, authenticated;
grant insert, update on public.chain_tokens to authenticated;

-- One row of launch settings: the buyer wallet that takes the integrator share.
create table if not exists public.chain_token_settings (
  id int primary key default 1 check (id = 1),
  buyer_wallet text check (buyer_wallet is null or buyer_wallet ~* '^0x[0-9a-f]{40}$'),
  updated_at timestamptz not null default now()
);
insert into public.chain_token_settings (id) values (1) on conflict do nothing;

alter table public.chain_token_settings enable row level security;

drop policy if exists "token settings are public" on public.chain_token_settings;
create policy "token settings are public" on public.chain_token_settings
  for select using (true);

drop policy if exists "admins set token settings" on public.chain_token_settings;
create policy "admins set token settings" on public.chain_token_settings
  for update
  using (public.has_role((select auth.uid()), 'admin'::public.app_role))
  with check (public.has_role((select auth.uid()), 'admin'::public.app_role));

grant select on public.chain_token_settings to anon, authenticated;
grant update on public.chain_token_settings to authenticated;

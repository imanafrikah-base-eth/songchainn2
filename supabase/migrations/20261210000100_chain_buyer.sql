-- The SONGCHAINN buyer job (IMan, 9 Dec 2026: the platform that pays the artist the most).
--
-- Every artist and song token on Clanker V5 names SONGCHAINN's buyer wallet
-- (chain_token_settings.buyer_wallet) as its integrator: 5% of the tax after Clanker's cut.
-- The Clanker hook credits that share to the fee escrow per pool and logs
-- IntegratorTaxCredited(poolId, recipient, currency, amount). The chain-buyer function:
--   1. reads those logs for the buyer wallet and records each one here, against the token
--      whose pool it came from (chain_tokens.pool_id),
--   2. claims the escrow balance into the buyer wallet,
--   3. spends what each token earned: half buys the artist's own token, half buys
--      $SONGCHAINN, and both go straight to the artist's wallet in the swap itself.
-- What a token earned and what was spent for it are both in these tables, so an artist can
-- be shown exactly what their buys were. Nothing here holds a key: the key is the
-- CHAIN_BUYER_KEY function secret.

create table if not exists public.chain_buyer_state (
  id int primary key default 1 check (id = 1),
  last_block bigint,
  last_run_at timestamptz not null default 'epoch',
  updated_at timestamptz not null default now()
);
insert into public.chain_buyer_state (id) values (1) on conflict do nothing;

-- One row per IntegratorTaxCredited log paid to the buyer wallet.
create table if not exists public.chain_buyer_credits (
  id bigserial primary key,
  tx_hash text not null check (tx_hash ~* '^0x[0-9a-f]{64}$'),
  log_index int not null,
  block_number bigint not null,
  pool_id text not null,
  chain_token_id uuid references public.chain_tokens(id) on delete set null,
  amount_wei numeric not null check (amount_wei >= 0),
  created_at timestamptz not null default now(),
  unique (tx_hash, log_index)
);
create index if not exists chain_buyer_credits_token_idx on public.chain_buyer_credits (chain_token_id);

-- One row per buy. Written as 'pending' BEFORE the transaction is sent, so a crash
-- between sending and recording can never spend the same credit twice: pending counts as
-- spent until an admin looks at it.
create table if not exists public.chain_buyer_buys (
  id bigserial primary key,
  chain_token_id uuid not null references public.chain_tokens(id) on delete cascade,
  half text not null check (half in ('artist', 'platform')),
  buy_token text not null check (buy_token ~* '^0x[0-9a-f]{40}$'),
  recipient text not null check (recipient ~* '^0x[0-9a-f]{40}$'),
  eth_wei numeric not null check (eth_wei > 0),
  min_out numeric,
  tx_hash text check (tx_hash is null or tx_hash ~* '^0x[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chain_buyer_buys_token_idx on public.chain_buyer_buys (chain_token_id);

alter table public.chain_buyer_state enable row level security;
alter table public.chain_buyer_credits enable row level security;
alter table public.chain_buyer_buys enable row level security;

-- Public: what each token earned for its artist and what was bought with it. Amounts and
-- public transaction hashes only, all of it readable on Base anyway.
drop policy if exists "buyer credits are public" on public.chain_buyer_credits;
create policy "buyer credits are public" on public.chain_buyer_credits for select using (true);
drop policy if exists "buyer buys are public" on public.chain_buyer_buys;
create policy "buyer buys are public" on public.chain_buyer_buys for select using (true);
drop policy if exists "admins read buyer state" on public.chain_buyer_state;
create policy "admins read buyer state" on public.chain_buyer_state for select
  using (public.has_role((select auth.uid()), 'admin'::public.app_role));

revoke all on public.chain_buyer_state, public.chain_buyer_credits, public.chain_buyer_buys from anon, authenticated;
grant select on public.chain_buyer_credits, public.chain_buyer_buys to anon, authenticated;
grant select on public.chain_buyer_state to authenticated;

-- At most one run every p_min_gap, however often it is woken.
create or replace function public.chain_buyer_claim_run(p_min_gap interval default interval '5 minutes')
returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.chain_buyer_state
       set last_run_at = now(), updated_at = now()
     where id = 1 and last_run_at <= now() - p_min_gap
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke all on function public.chain_buyer_claim_run(interval) from public, anon, authenticated;
grant execute on function public.chain_buyer_claim_run(interval) to service_role;

-- Every hour. The call carries no secret: the function only acts on what is on chain and
-- in these tables, at most once per 5 minutes, and does nothing until CHAIN_BUYER_KEY is set
-- and matches chain_token_settings.buyer_wallet.
create extension if not exists pg_net with schema extensions;
do $$
begin
  if exists (select 1 from cron.job where jobname = 'chain-buyer') then
    perform cron.unschedule('chain-buyer');
  end if;
  perform cron.schedule(
    'chain-buyer',
    '17 * * * *',
    $job$select net.http_post(
      url := 'https://wsjhbfmzbonxmxaaassu.supabase.co/functions/v1/chain-buyer',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb
    )$job$
  );
end;
$$;

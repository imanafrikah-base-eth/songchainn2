-- SONGCHAINN mirrored on Sparkz (founder, 2 Dec 2026; Zaal OK'd it the same day).
--
-- Every verified artist gets their own Hearth on trysparkz.com, owned by their wallet
-- (no Farcaster), and appears as a Spark on the SONGCHAINN Hearth ("<artist> joined
-- SONGCHAINN"). Every song they release becomes a Spark on their own Hearth.
-- SONGCHAINN stays the source of truth; Sparkz only mirrors it, and every link points
-- back at songchainn.xyz. The sparkz-sync edge function does the sending with the
-- scoped partner token (Sparkz PRs #506 and #507); this file holds what it reads and
-- writes, and the schedule that wakes it.
--
-- Who is mirrored: artist_accounts rows that are verified, have a real login (never a
-- qa-*@songchainn.test sweep account), are not on a break, and have a name. The same
-- verified-only rule as the front store. A Hearth still opens as "pending" on Sparkz
-- and an admin there approves it.
--
-- Safe to re-run.

-- What has been mirrored, and what failed. Server only: no browser reads or writes it.
create table if not exists public.sparkz_links (
  kind          text not null check (kind in ('artist', 'song')),
  songchainn_id text not null,
  hearth_slug   text,
  spark_id      uuid,
  synced_at     timestamptz,
  attempts      integer not null default 0,
  last_error    text,
  updated_at    timestamptz not null default now(),
  primary key (kind, songchainn_id)
);

alter table public.sparkz_links enable row level security;
revoke all on public.sparkz_links from anon, authenticated;

-- One row: when the sync last ran, so it never runs more often than once a minute,
-- however often it is called.
create table if not exists public.sparkz_sync_state (
  id          integer primary key default 1 check (id = 1),
  last_run_at timestamptz not null default 'epoch'
);
insert into public.sparkz_sync_state (id) values (1) on conflict (id) do nothing;

alter table public.sparkz_sync_state enable row level security;
revoke all on public.sparkz_sync_state from anon, authenticated;

-- Take the run if the last one was at least p_min_gap ago. Atomic: two calls at once
-- cannot both get true.
create or replace function public.sparkz_claim_run(p_min_gap interval default interval '60 seconds')
returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.sparkz_sync_state
       set last_run_at = now()
     where id = 1 and last_run_at <= now() - p_min_gap
    returning 1
  )
  select exists (select 1 from claimed);
$$;

-- Artists waiting to be mirrored, with what their Hearth needs. A failed one is
-- retried up to five times, then left for a person to look at (last_error).
create or replace function public.sparkz_pending_artists(p_limit integer default 5)
returns table (artist_id text, name text, image text, wallet text)
language sql
stable
security definer
set search_path = public
as $$
  select aa.artist_id, n.name, img.image, w.wallet
  from public.artist_accounts aa
  join auth.users u on u.id = aa.user_id
  left join public.artist_wallets aw on aw.artist_id = aa.artist_id
  left join public.audience_profiles ap on ap.user_id = aa.user_id
  left join public.sparkz_links l on l.kind = 'artist' and l.songchainn_id = aa.artist_id
  left join lateral (
    select s.artist_name, s.artist_image_url
    from public.songs s
    where s.artist_id = aa.artist_id and coalesce(btrim(s.artist_name), '') <> ''
    order by s.created_at desc
    limit 1
  ) ls on true
  cross join lateral (
    select coalesce(
      nullif(btrim(aw.artist_name), ''),
      nullif(btrim(ls.artist_name), ''),
      nullif(btrim(ap.display_name), ''),
      nullif(btrim(ap.profile_name), '')
    ) as name
  ) n
  cross join lateral (
    select coalesce(
      case when ap.profile_picture_url like 'https://%' then ap.profile_picture_url end,
      case when ap.avatar_url like 'https://%' then ap.avatar_url end,
      case when ls.artist_image_url like 'https://%' then ls.artist_image_url end
    ) as image
  ) img
  cross join lateral (
    select coalesce(
      (select lower(uw.address)
         from public.user_wallets uw
        where uw.user_id = aa.user_id and uw.is_active and uw.address ~* '^0x[0-9a-f]{40}$'
        order by uw.last_used_at desc nulls last
        limit 1),
      case when aw.wallet_address ~* '^0x[0-9a-f]{40}$' then lower(aw.wallet_address) end,
      case when ap.wallet_address ~* '^0x[0-9a-f]{40}$' then lower(ap.wallet_address) end
    ) as wallet
  ) w
  where aa.is_verified
    and aa.user_id is not null
    and coalesce(u.email, '') not ilike '%@songchainn.test'
    and n.name is not null
    and not exists (select 1 from public.paused_artists p where lower(p.artist_id) = lower(aa.artist_id))
    and (l.songchainn_id is null or (l.synced_at is null and l.attempts < 5))
  order by aa.claimed_at nulls last, aa.created_at
  limit greatest(1, least(p_limit, 50));
$$;

-- Released songs of artists already on Sparkz that are not mirrored yet. The same
-- release rules as the app's catalogue: published, has an artist, its day has come.
create or replace function public.sparkz_pending_songs(p_limit integer default 25)
returns table (song_id text, title text, artist_id text, artist_name text, hearth_slug text)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, s.title, s.artist_id, coalesce(nullif(btrim(s.artist_name), ''), aw.artist_name), al.hearth_slug
  from public.songs s
  join public.sparkz_links al
    on al.kind = 'artist' and al.songchainn_id = s.artist_id and al.synced_at is not null and al.hearth_slug is not null
  left join public.artist_wallets aw on aw.artist_id = s.artist_id
  left join public.sparkz_links sl on sl.kind = 'song' and sl.songchainn_id = s.id
  where s.is_published
    and coalesce(btrim(s.title), '') <> ''
    and (s.release_date is null or s.release_date <= current_date)
    and (s.release_at is null or s.release_at <= now())
    and not exists (select 1 from public.paused_artists p where lower(p.artist_id) = lower(s.artist_id))
    and (sl.songchainn_id is null or (sl.synced_at is null and sl.attempts < 5))
  order by coalesce(s.published_at, s.created_at)
  limit greatest(1, least(p_limit, 100));
$$;

-- Record one outcome. p_error null means it went through.
create or replace function public.sparkz_record(
  p_kind text, p_id text, p_hearth_slug text, p_spark_id uuid, p_error text
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.sparkz_links as l (kind, songchainn_id, hearth_slug, spark_id, synced_at, attempts, last_error, updated_at)
  values (
    p_kind, p_id, p_hearth_slug, p_spark_id,
    case when p_error is null then now() end,
    case when p_error is null then 0 else 1 end,
    left(p_error, 500), now()
  )
  on conflict (kind, songchainn_id) do update set
    hearth_slug = coalesce(excluded.hearth_slug, l.hearth_slug),
    spark_id    = coalesce(excluded.spark_id, l.spark_id),
    synced_at   = case when p_error is null then now() else l.synced_at end,
    attempts    = case when p_error is null then 0 else l.attempts + 1 end,
    last_error  = left(p_error, 500),
    updated_at  = now();
$$;

-- Server only. These read auth.users and write the queue, so no browser may call them.
revoke all on function public.sparkz_claim_run(interval) from public, anon, authenticated;
revoke all on function public.sparkz_pending_artists(integer) from public, anon, authenticated;
revoke all on function public.sparkz_pending_songs(integer) from public, anon, authenticated;
revoke all on function public.sparkz_record(text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.sparkz_claim_run(interval) to service_role;
grant execute on function public.sparkz_pending_artists(integer) to service_role;
grant execute on function public.sparkz_pending_songs(integer) to service_role;
grant execute on function public.sparkz_record(text, text, text, uuid, text) to service_role;

-- The schedule: every 10 minutes, wake sparkz-sync. The function holds no secret in
-- this call: it only mirrors what the database already says, at most once a minute,
-- and does nothing until SPARKZ_SONGCHAINN_TOKEN is set as a function secret.
create extension if not exists pg_net with schema extensions;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'sparkz-sync') then
    perform cron.unschedule('sparkz-sync');
  end if;
  perform cron.schedule(
    'sparkz-sync',
    '*/10 * * * *',
    $job$select net.http_post(
      url := 'https://wsjhbfmzbonxmxaaassu.supabase.co/functions/v1/sparkz-sync',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb
    )$job$
  );
end;
$$;

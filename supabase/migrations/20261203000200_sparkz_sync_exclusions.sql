-- Artists the Sparkz mirror leaves out (founder, 3 Dec 2026).
--
-- THE ZAO is a verified SONGCHAINN artist account, but on Sparkz a Hearth named "THE
-- ZAO" would read as the organisation itself, so it is never mirrored. Excluded rows
-- stay in sparkz_links with excluded = true; set it back to false to let one through.
-- Its songs never go either: song Sparks only go to artists already mirrored.
-- Safe to re-run.

alter table public.sparkz_links add column if not exists excluded boolean not null default false;

insert into public.sparkz_links (kind, songchainn_id, excluded, last_error)
values ('artist', 'u-7daa0f78-4df6-4de0-ab38-879db868d11e', true, 'Left out: THE ZAO is the organisation, not an artist Hearth (IMan, 3 Dec 2026)')
on conflict (kind, songchainn_id) do update set excluded = true, last_error = excluded.last_error, updated_at = now();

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
    and not coalesce(l.excluded, false)
    and not exists (select 1 from public.paused_artists p where lower(p.artist_id) = lower(aa.artist_id))
    and (l.songchainn_id is null or (l.synced_at is null and l.attempts < 5))
  order by aa.claimed_at nulls last, aa.created_at
  limit greatest(1, least(p_limit, 50));
$$;

revoke all on function public.sparkz_pending_artists(integer) from public, anon, authenticated;
grant execute on function public.sparkz_pending_artists(integer) to service_role;

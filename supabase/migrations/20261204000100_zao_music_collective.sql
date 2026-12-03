-- ZAO Music: the artists who release with the collective (ZAOresearch doc 2759, Drop 001
-- on Sat 9 Jan 2027). On Sparkz their artist Hearths sit under the ZAO Music parent
-- Hearth (Sparkz #523): the sync sends collective "zao-music" for them.
--
-- An admin adds or removes an artist from /admin. Membership is public (the ZAO Music
-- page lists its artists), so anyone may read it; only an admin may change it.
-- An artist added after their Hearth was already mirrored is sent again, once, so the
-- existing Hearth picks up its parent. Removing an artist here does not detach the Hearth
-- on Sparkz: that stays an admin call there.
-- To send an artist again (say, added before Sparkz could take a collective), remove and
-- add them: added_at moves forward and the next run re-sends.
-- Safe to re-run.

create table if not exists public.zao_music_artists (
  artist_id text primary key,
  added_at timestamptz not null default now(),
  added_by uuid default auth.uid()
);

alter table public.zao_music_artists enable row level security;

drop policy if exists "zao music artists are public" on public.zao_music_artists;
create policy "zao music artists are public" on public.zao_music_artists
  for select using (true);

drop policy if exists "admins add zao music artists" on public.zao_music_artists;
create policy "admins add zao music artists" on public.zao_music_artists
  for insert to authenticated with check (public.is_admin(auth.uid()));

drop policy if exists "admins remove zao music artists" on public.zao_music_artists;
create policy "admins remove zao music artists" on public.zao_music_artists
  for delete to authenticated using (public.is_admin(auth.uid()));

-- Who added an artist is not public: readers get the artist and the date only.
revoke select on public.zao_music_artists from anon, authenticated;
grant select (artist_id, added_at) on public.zao_music_artists to anon, authenticated;
grant insert, delete on public.zao_music_artists to authenticated;

-- The return type gains a column, so the function is dropped and made again.
drop function if exists public.sparkz_pending_artists(integer);

create function public.sparkz_pending_artists(p_limit integer default 5)
returns table (artist_id text, name text, image text, wallet text, collective text)
language sql
stable
security definer
set search_path = public
as $$
  select aa.artist_id, n.name, img.image, w.wallet,
         case when z.artist_id is not null then 'zao-music' end as collective
  from public.artist_accounts aa
  join auth.users u on u.id = aa.user_id
  left join public.artist_wallets aw on aw.artist_id = aa.artist_id
  left join public.audience_profiles ap on ap.user_id = aa.user_id
  left join public.sparkz_links l on l.kind = 'artist' and l.songchainn_id = aa.artist_id
  left join public.zao_music_artists z on z.artist_id = aa.artist_id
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
    and (
      l.songchainn_id is null
      or (l.synced_at is null and l.attempts < 5)
      -- Joined ZAO Music after their Hearth was mirrored: send once more for the parent.
      or (l.synced_at is not null and z.added_at > l.synced_at and l.attempts < 5)
    )
  -- ZAO Music artists first, so the drop's Hearths are ready before the rest of the queue.
  order by (z.artist_id is null), aa.claimed_at nulls last, aa.created_at
  limit greatest(1, least(p_limit, 50));
$$;

revoke all on function public.sparkz_pending_artists(integer) from public, anon, authenticated;
grant execute on function public.sparkz_pending_artists(integer) to service_role;

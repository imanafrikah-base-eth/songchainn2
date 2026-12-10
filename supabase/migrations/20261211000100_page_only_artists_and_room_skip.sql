-- 11 Dec 2026, IMan:
-- 1. Some artists' music is "page only": it lives on their own artist page and song pages,
--    and nowhere else (not the Room, the Store, search, DJ $huffle or the public feed).
--    Geezy2126 is the first.
-- 2. An admin can press Next in the Room: the record playing ends for everyone and the
--    next one starts at once.

create table if not exists public.page_only_artists (
  artist_id text primary key,
  note text,
  created_at timestamptz not null default now()
);

alter table public.page_only_artists enable row level security;

drop policy if exists "page_only_artists readable" on public.page_only_artists;
create policy "page_only_artists readable" on public.page_only_artists
  for select to anon, authenticated using (true);

drop policy if exists "page_only_artists admin write" on public.page_only_artists;
create policy "page_only_artists admin write" on public.page_only_artists
  for all to authenticated
  using (exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role::text = 'admin'))
  with check (exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role::text = 'admin'));

grant select on public.page_only_artists to anon, authenticated;
grant insert, update, delete on public.page_only_artists to authenticated;

insert into public.page_only_artists (artist_id, note)
values ('u-ed709451-a187-4acf-bea0-ed15212888a3', 'Geezy2126: IMan, 11 Dec 2026, his music only on his own page')
on conflict (artist_id) do nothing;

-- The Room's catalogue leaves page-only artists out, as it does artists on a break.
create or replace function public.room_catalog()
 returns table(song_id text, lead_key text, artist_keys text[], duration_seconds numeric, length_known boolean)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with uploads as (
    select
      s.id as song_id,
      'id:' || lower(s.artist_id) as lead_key,
      array(
        select distinct k from (
          select 'id:' || lower(s.artist_id) as k
          union all
          select 'id:' || lower(f->>'artistId')
            from jsonb_array_elements(case when jsonb_typeof(s.featured) = 'array' then s.featured else '[]'::jsonb end) f
           where f->>'collab' = 'true' and coalesce(trim(f->>'artistId'), '') <> ''
          union all
          select 'name:' || lower(trim(p))
            from regexp_split_to_table(coalesce(s.artist_name, ''), '\s*(?:&|,|\mx\M|\mft\.?|\mfeat\.?|\mfeaturing\M)\s*', 'i') p
           where trim(p) <> ''
        ) keys
      ) as artist_keys,
      s.duration_seconds
    from public.songs s
    where s.is_published
      and s.artist_id is not null
      and s.audio_url is not null
      and coalesce(trim(s.title), '') <> ''
      and coalesce(trim(s.artist_name), '') <> ''
      and (s.release_date is null or s.release_date <= current_date)
      and (s.release_at is null or s.release_at <= now())
      and not exists (select 1 from public.room_founding_songs f where f.song_id = s.id)
  ), everything as (
    select f.song_id, f.lead_key, f.artist_keys, f.duration_seconds from public.room_founding_songs f
    union all
    select u.song_id, u.lead_key, u.artist_keys, u.duration_seconds from uploads u
  )
  select e.song_id, e.lead_key, e.artist_keys,
         coalesce(e.duration_seconds, l.seconds, 240),
         (e.duration_seconds is not null or l.seconds is not null)
    from everything e
    left join public.room_song_lengths l on l.song_id = e.song_id
   where not exists (
     select 1 from public.artist_pauses pa
      where pa.artist_id is not null and ('id:' || lower(pa.artist_id)) = any (e.artist_keys)
   )
     and not exists (
     select 1 from public.page_only_artists po
      where ('id:' || lower(po.artist_id)) = any (e.artist_keys)
   );
$function$;

-- Next, for admins. The record on now ends this second; whatever was lined up after it is
-- cleared (a listener's request goes back to the front of the line, it is not lost) and the
-- schedule is rebuilt from now. Every listener's Room follows through the room_timeline
-- realtime feed.
create or replace function public.room_skip()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_room text := 'global';
  v_now timestamptz := now();
begin
  if not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role::text = 'admin') then
    raise exception 'Only an admin can skip the Room.';
  end if;

  perform pg_advisory_xact_lock(hashtext('room_timeline:' || v_room));

  -- Requests that were lined up go back in the queue, in their old order.
  update public.room_song_requests r
     set status = 'queued'
    from public.room_timeline t
   where t.room_id = v_room and t.starts_at > v_now and t.request_id = r.id;

  delete from public.room_timeline t where t.room_id = v_room and t.starts_at > v_now;

  update public.room_timeline t
     set ends_at = v_now,
         duration_seconds = greatest(extract(epoch from (v_now - t.starts_at)), 0)
   where t.room_id = v_room and t.starts_at <= v_now and t.ends_at > v_now;

  perform public.room_extend(v_room);
  return public.room_now();
end;
$function$;

revoke all on function public.room_skip() from public, anon;
grant execute on function public.room_skip() to authenticated;

-- Geezy is out of the Room from now: anything of his still lined up goes, and a record of
-- his on air ends.
do $$
declare
  v_now timestamptz := now();
begin
  delete from public.room_timeline t
   using public.songs s
   where t.room_id = 'global' and t.starts_at > v_now and s.id::text = t.song_id
     and s.artist_id = 'u-ed709451-a187-4acf-bea0-ed15212888a3';
  update public.room_timeline t
     set ends_at = v_now, duration_seconds = greatest(extract(epoch from (v_now - t.starts_at)), 0)
    from public.songs s
   where t.room_id = 'global' and t.starts_at <= v_now and t.ends_at > v_now and s.id::text = t.song_id
     and s.artist_id = 'u-ed709451-a187-4acf-bea0-ed15212888a3';
  update public.room_song_requests r set status = 'expired'
    from public.songs s
   where r.status = 'queued' and s.id::text = r.song_id
     and s.artist_id = 'u-ed709451-a187-4acf-bea0-ed15212888a3';
  perform public.room_extend('global');
end $$;

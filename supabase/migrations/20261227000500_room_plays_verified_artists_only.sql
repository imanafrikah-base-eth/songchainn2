-- 27 Dec 2026, IMan: the Room is front of house, so it follows the front store rule
-- (src/lib/placement.ts): founding songs always, uploads only from an artist he has verified.
-- Nothing is unpublished. The moment an artist is verified, their songs join the Room.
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
      and exists (
        select 1 from public.artist_accounts a
         where lower(a.artist_id) = lower(s.artist_id) and a.is_verified
      )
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

-- Anything already lined up that no longer belongs leaves the schedule. Waiting requests for
-- such a song are expired by room_extend itself.
do $$
begin
  perform pg_advisory_xact_lock(hashtext('room_timeline:global'));
  update public.room_song_requests r set status = 'expired'
    from public.room_timeline t
   where t.room_id = 'global' and t.starts_at > now() and t.request_id = r.id
     and not exists (select 1 from public.room_catalog() c where c.song_id = t.song_id);
  delete from public.room_timeline t
   where t.room_id = 'global' and t.starts_at > now()
     and not exists (select 1 from public.room_catalog() c where c.song_id = t.song_id);
end $$;

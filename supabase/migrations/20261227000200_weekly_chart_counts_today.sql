-- The Weekly Chart counts a play when it happens.
--
-- It used to stop at the last midnight, so a song played today kept yesterday's
-- number and place until tomorrow (founder, 27 Dec 2026: "all numbers must
-- count"). Now it is today plus the seven days before it.
--
-- It also read only public.songs, and four founding songs (229 to 232) live in
-- the app's own catalogue and the Room without a row there, so they could never
-- chart however often they were played. They come from room_founding_songs.

create or replace function public.daily_top_songs(p_limit integer default 10)
 returns table(song_id text, plays_week bigint)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with midnight as (select date_trunc('day', now() at time zone 'Africa/Johannesburg') at time zone 'Africa/Johannesburg' as t),
  week as (
    select sa.song_id, (count(*) filter (where sa.group_key is null) + count(distinct sa.group_key))::bigint as plays
      from public.song_analytics sa, midnight m
     where sa.event_type = 'play' and sa.created_at >= m.t - interval '7 days'
     group by sa.song_id
  ),
  playable as (
    select s.id
      from public.songs s
     where s.is_published
       and (s.release_at is null or s.release_at <= now())
       and (s.release_date is null or s.release_date <= current_date)
       and not exists (select 1 from public.paused_artists pa where lower(pa.artist_id) = lower(s.artist_id))
    union
    select f.song_id
      from public.room_founding_songs f
     where not exists (select 1 from public.songs s where s.id = f.song_id)
       and not exists (select 1 from public.paused_artists pa where 'id:' || lower(pa.artist_id) = any (f.artist_keys))
  )
  select pl.id, coalesce(w.plays, 0)
    from playable pl
    left join week w on w.song_id = pl.id
    left join public.get_song_popularity() p on p.song_id = pl.id
   order by coalesce(w.plays, 0) desc, coalesce(p.play_count, 0) desc, pl.id
   limit least(greatest(coalesce(p_limit, 10), 1), 50);
$function$;

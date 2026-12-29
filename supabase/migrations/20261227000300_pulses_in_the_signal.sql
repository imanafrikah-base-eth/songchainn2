-- Pulses join the public signal that Sparkz shows (IMan, 27 Dec 2026).
-- Counts and moments only, never who pulsed. One moment per song, so somebody
-- pulsing one record all evening cannot push everything else off the list.
create or replace function public.public_signal()
 returns json
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with moments as (
    (select 'release' as kind, s.id as song_id, s.artist_id, coalesce(s.release_at, s.published_at, s.created_at) as at, null::text as note
       from public.songs s
      where s.is_published and (s.release_at is null or s.release_at <= now()) and (s.release_date is null or s.release_date <= current_date)
      order by 4 desc nulls last limit 8)
    union all
    (select 'song_support', ls.song_id, null, ls.created_at, null from public.liked_songs ls order by ls.created_at desc limit 8)
    union all
    (select 'artist_support', null, la.artist_id, la.created_at, null from public.liked_artists la order by la.created_at desc limit 8)
    union all
    (select case ss.kind when 'song' then 'song_support' else 'artist_support' end,
            case ss.kind when 'song' then ss.songchainn_id end, case ss.kind when 'artist' then ss.songchainn_id end, ss.created_at, 'sparkz'
       from public.sparkz_support ss order by ss.created_at desc limit 8)
    union all
    (select 'pulse', p.song_id, null, p.created_at,
            case when p.position_seconds >= 1 then floor(p.position_seconds / 60)::int::text || ':' || lpad((floor(p.position_seconds)::int % 60)::text, 2, '0') end
       from (select distinct on (sa.song_id) sa.song_id, sa.created_at, sa.position_seconds
               from public.song_analytics sa
              where sa.event_type = 'pulse' and sa.song_id is not null and sa.created_at >= now() - interval '7 days'
              order by sa.song_id, sa.created_at desc) p
      order by p.created_at desc limit 4)
    union all
    (select 'battle', null, null, coalesce(b.ended_at, b.ended_time, b.updated_at),
            case b.winner when 'A' then b.artist_a_name || ' beat ' || b.artist_b_name else b.artist_b_name || ' beat ' || b.artist_a_name end
       from public.battles b where b.status = 'ended' and b.winner in ('A', 'B') and b.hidden_at is null order by 4 desc nulls last limit 2)
  )
  select json_build_object(
    'plays_week', (select count(*) from public.song_analytics where event_type = 'play' and created_at >= now() - interval '7 days'),
    'plays_total', (select coalesce(sum(play_count), 0) from public.get_song_popularity()),
    'pulses_week', (select count(*) from public.song_analytics where event_type = 'pulse' and created_at >= now() - interval '7 days'),
    'pulses_total', (select count(*) from public.song_analytics where event_type = 'pulse'),
    'song_pulses', (select coalesce(json_object_agg(x.song_id, x.n), '{}') from (
                      select song_id, count(*) n from public.song_analytics
                       where event_type = 'pulse' and song_id is not null and created_at >= now() - interval '7 days' group by song_id) x),
    'live_battle', (select json_build_object('a', b.artist_a_name, 'b', b.artist_b_name) from public.battles b
                     where b.status = 'live' and b.hidden_at is null order by b.updated_at desc limit 1),
    'moments', (select coalesce(json_agg(json_build_object('kind', m.kind, 'song_id', m.song_id, 'artist_id', m.artist_id, 'at', m.at, 'note', m.note) order by m.at desc), '[]')
                  from (select * from moments where at is not null order by at desc limit 14) m));
$function$;

-- Two leaderboards (founder, 3 Dec 2026): "remove artists from top fans, weights are fine".
--
-- Top Fans stays listeners only: an account with an artist_accounts row is no longer on
-- it. Top Musicians ranks verified artists (the front-store rule) by what fans do with
-- THEIR music:
--   play 1, pulse 1, like 3, new follower 5, battle win 25.
-- None of an artist's own plays, likes or follows count, and neither do the
-- @songchainn.test sweep accounts. A battle win is credited through the winning song's
-- artist, or, for founding records with no songs row, through the battle's artist name
-- (free text that drifts, e.g. "7ROO7H" / "7ROO7H BASED"); hidden battles and an artist
-- against themselves do not count.
-- _period 'week' counts the last 7 days, anything else all time.
-- Safe to re-run.

create or replace function public.get_points_leaderboard(_limit integer default 50)
returns table (rank bigint, user_id uuid, display_name text, avatar_url text, lifetime_points bigint, tier text, is_og boolean)
language sql
stable
security definer
set search_path = public
as $$
  select
    row_number() over (order by up.lifetime_points desc, up.updated_at asc) as rank,
    up.user_id,
    public.safe_display_name(coalesce(ap.display_name, ap.profile_name, ap.username)) as display_name,
    coalesce(ap.profile_picture_url, ap.avatar_url) as avatar_url,
    up.lifetime_points,
    public.points_tier(up.lifetime_points) as tier,
    up.is_og
  from public.user_points up
  left join public.audience_profiles ap on ap.user_id = up.user_id
  where up.lifetime_points > 0
    -- Musicians have their own board.
    and not exists (select 1 from public.artist_accounts aa where aa.user_id = up.user_id)
  order by up.lifetime_points desc, up.updated_at asc
  limit least(greatest(coalesce(_limit, 50), 1), 200);
$$;

create or replace function public.get_musician_leaderboard(_period text default 'week', _limit integer default 50)
returns table (
  rank bigint, artist_id text, user_id uuid, display_name text, avatar_url text,
  score bigint, plays bigint, pulses bigint, likes bigint, follows bigint, wins bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with since as (
    select case when _period = 'week' then now() - interval '7 days' else '-infinity'::timestamptz end as t
  ),
  testers as (
    select u.id from auth.users u where coalesce(u.email, '') ilike '%@songchainn.test'
  ),
  artists as (
    select aa.artist_id, aa.user_id
    from public.artist_accounts aa
    join auth.users u on u.id = aa.user_id
    where aa.is_verified
      and coalesce(u.email, '') not ilike '%@songchainn.test'
      and not exists (select 1 from public.paused_artists p where lower(p.artist_id) = lower(aa.artist_id))
  ),
  listens as (
    select s.artist_id,
           count(*) filter (where sa.event_type = 'play') as plays,
           count(*) filter (where sa.event_type = 'pulse') as pulses
    from public.song_analytics sa
    join public.songs s on s.id = sa.song_id
    join artists a on a.artist_id = s.artist_id
    where sa.event_type in ('play', 'pulse')
      and sa.created_at >= (select t from since)
      and sa.user_id is distinct from a.user_id
      and (sa.user_id is null or sa.user_id not in (select id from testers))
    group by s.artist_id
  ),
  song_likes as (
    select s.artist_id, count(*) as likes
    from public.liked_songs ls
    join public.songs s on s.id = ls.song_id
    join artists a on a.artist_id = s.artist_id
    where ls.created_at >= (select t from since)
      and ls.user_id is distinct from a.user_id
      and ls.user_id not in (select id from testers)
    group by s.artist_id
  ),
  followers as (
    select la.artist_id, count(*) as follows
    from public.liked_artists la
    join artists a on a.artist_id = la.artist_id
    where la.created_at >= (select t from since)
      and la.user_id is distinct from a.user_id
      and la.user_id not in (select id from testers)
    group by la.artist_id
  ),
  -- Every name an artist goes by, lowercased, for battles whose songs are founding
  -- records with no songs row (their ids live in the app's own catalogue).
  artist_names as (
    select distinct a.artist_id, lower(btrim(x.n)) as n
    from artists a
    left join public.audience_profiles ap on ap.user_id = a.user_id
    cross join lateral (
      select ap.display_name as n
      union all select ap.profile_name
      union all select s.artist_name from public.songs s where s.artist_id = a.artist_id
    ) x
    where coalesce(btrim(x.n), '') <> ''
  ),
  battle_raw as (
    select
      case b.winner when 'A' then b.songs_a->0->>'id' else b.songs_b->0->>'id' end as win_song,
      case b.winner when 'A' then b.songs_b->0->>'id' else b.songs_a->0->>'id' end as lose_song,
      lower(btrim(case b.winner when 'A' then b.artist_a_name else b.artist_b_name end)) as win_name,
      lower(btrim(case b.winner when 'A' then b.artist_b_name else b.artist_a_name end)) as lose_name
    from public.battles b
    where b.status = 'ended'
      and b.winner in ('A', 'B')
      and b.hidden_at is null
      and coalesce(b.ended_at, b.ended_time, b.updated_at) >= (select t from since)
  ),
  -- The winning song's artist first; else the battle's artist name, exactly or followed
  -- by more words ("7ROO7H BASED" is 7ROO7H), the longest name winning a tie.
  battle_sides as (
    select
      coalesce(
        (select s.artist_id from public.songs s where s.id = br.win_song),
        (select an.artist_id from artist_names an
          where br.win_name = an.n or br.win_name like an.n || ' %'
          order by length(an.n) desc limit 1)
      ) as winner_artist,
      coalesce(
        (select s.artist_id from public.songs s where s.id = br.lose_song),
        (select an.artist_id from artist_names an
          where br.lose_name = an.n or br.lose_name like an.n || ' %'
          order by length(an.n) desc limit 1)
      ) as loser_artist
    from battle_raw br
  ),
  battle_wins as (
    select winner_artist as artist_id, count(*) as wins
    from battle_sides
    where winner_artist is not null and winner_artist is distinct from loser_artist
    group by winner_artist
  ),
  scored as (
    select a.artist_id, a.user_id,
           coalesce(l.plays, 0) as plays,
           coalesce(l.pulses, 0) as pulses,
           coalesce(sl.likes, 0) as likes,
           coalesce(f.follows, 0) as follows,
           coalesce(w.wins, 0) as wins,
           coalesce(l.plays, 0) + coalesce(l.pulses, 0) + 3 * coalesce(sl.likes, 0)
             + 5 * coalesce(f.follows, 0) + 25 * coalesce(w.wins, 0) as score
    from artists a
    left join listens l on l.artist_id = a.artist_id
    left join song_likes sl on sl.artist_id = a.artist_id
    left join followers f on f.artist_id = a.artist_id
    left join battle_wins w on w.artist_id = a.artist_id
  )
  select
    row_number() over (order by sc.score desc, sc.wins desc, sc.artist_id) as rank,
    sc.artist_id,
    sc.user_id,
    public.safe_display_name(coalesce(
      nullif(btrim(aw.artist_name), ''),
      nullif(btrim(ls.artist_name), ''),
      nullif(btrim(ap.display_name), ''),
      nullif(btrim(ap.profile_name), '')
    )) as display_name,
    coalesce(
      case when ap.profile_picture_url like 'https://%' then ap.profile_picture_url end,
      case when ap.avatar_url like 'https://%' then ap.avatar_url end,
      case when ls.artist_image_url like 'https://%' then ls.artist_image_url end
    ) as avatar_url,
    sc.score, sc.plays, sc.pulses, sc.likes, sc.follows, sc.wins
  from scored sc
  left join public.artist_wallets aw on aw.artist_id = sc.artist_id
  left join public.audience_profiles ap on ap.user_id = sc.user_id
  left join lateral (
    select s.artist_name, s.artist_image_url
    from public.songs s
    where s.artist_id = sc.artist_id and coalesce(btrim(s.artist_name), '') <> ''
    order by s.created_at desc
    limit 1
  ) ls on true
  where sc.score > 0
  order by sc.score desc, sc.wins desc, sc.artist_id
  limit least(greatest(coalesce(_limit, 50), 1), 200);
$$;

-- Public, like Top Fans: it returns only names, pictures and counts.
revoke all on function public.get_musician_leaderboard(text, integer) from public;
grant execute on function public.get_musician_leaderboard(text, integer) to anon, authenticated;
grant execute on function public.get_points_leaderboard(integer) to anon, authenticated;

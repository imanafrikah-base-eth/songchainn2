-- SONGCHAINN and Sparkz as one place (IMan, 13 Dec 2026).
--   1. Every artist's real profile in one public read, for the Sparkz Hearths.
--   2. Founding artists' pictures and songs reach Sparkz (they are stored by name, not by id).
--   3. Support given on Sparkz counts here, and one person counts once across both.

-- 1. ---------------------------------------------------------------- support from Sparkz
create table if not exists public.sparkz_support (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('artist', 'song')),
  songchainn_id text not null,
  -- Sparkz's own key for the person, hashed there. Never a name or an email.
  backer_key text not null check (backer_key ~ '^[0-9a-f]{64}$'),
  -- Only when they signed in to Sparkz with it. Used to count one person once.
  wallet text check (wallet ~ '^0x[0-9a-f]{40}$'),
  created_at timestamptz not null default now(),
  unique (kind, songchainn_id, backer_key)
);
create index if not exists sparkz_support_wallet_idx on public.sparkz_support (wallet) where wallet is not null;
alter table public.sparkz_support enable row level security;
revoke all on public.sparkz_support from anon, authenticated;

-- Sparkz support from people who have not already supported the same thing here.
create or replace view public.sparkz_support_extra with (security_invoker = true) as
select ss.kind, ss.songchainn_id, ss.backer_key, ss.wallet, ss.created_at
  from public.sparkz_support ss
 where ss.wallet is null
    or not exists (
      select 1 from public.user_wallets uw
       where uw.address = ss.wallet
         and case ss.kind
               when 'artist' then exists (select 1 from public.liked_artists la where la.user_id = uw.user_id and la.artist_id = ss.songchainn_id)
               else exists (select 1 from public.liked_songs ls where ls.user_id = uw.user_id and ls.song_id = ss.songchainn_id)
             end);
revoke all on public.sparkz_support_extra from anon, authenticated;

-- The artist behind a song. Founding songs carry no artist id, only the name.
create or replace function public.artist_of_song(p_song_id text)
returns text language sql stable security definer set search_path to 'public' as $function$
  select coalesce(s.artist_id, w.owner_artist_id)
    from public.songs s
    left join public.artist_wallets w on s.artist_id is null and lower(btrim(w.artist_name)) = lower(btrim(s.artist_name))
   where s.id = p_song_id
   limit 1;
$function$;
revoke all on function public.artist_of_song(text) from public, anon, authenticated;

create or replace function public.record_sparkz_support(p_kind text, p_id text, p_backer_key text, p_wallet text default null)
returns boolean language plpgsql security definer set search_path to 'public' as $function$
declare v_new uuid; v_artist text; v_user uuid; v_title text;
begin
  if p_kind = 'artist' then
    v_artist := p_id;
  elsif p_kind = 'song' then
    select title into v_title from public.songs where id = p_id and is_published;
    v_artist := public.artist_of_song(p_id);
    if v_title is null then raise exception 'No such song.'; end if;
  else
    raise exception 'Unknown kind.';
  end if;
  select user_id into v_user from public.artist_accounts where artist_id = v_artist limit 1;
  if p_kind = 'artist' and v_user is null then raise exception 'No such artist.'; end if;

  insert into public.sparkz_support (kind, songchainn_id, backer_key, wallet)
  values (p_kind, p_id, p_backer_key, lower(p_wallet))
  on conflict (kind, songchainn_id, backer_key) do nothing
  returning id into v_new;
  if v_new is null then return false; end if;

  if v_user is not null then
    perform public.write_notification(v_user, null, 'announcement', 'New support on Sparkz',
      case when p_kind = 'song' then 'Somebody backed "' || v_title || '" on Sparkz. It counts on SONGCHAINN too.'
           else 'Somebody backed you on Sparkz. It counts on SONGCHAINN too.' end,
      null, jsonb_build_object('cta_path', '/studio'));
  end if;
  return true;
end $function$;
revoke all on function public.record_sparkz_support(text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_sparkz_support(text, text, text, text) to service_role;

-- 2. ------------------------------------------------------------- counts include Sparkz
create or replace function public.get_artist_follow_counts(artist_ids text[])
returns table(artist_id text, follower_count bigint)
language sql stable security definer set search_path to 'public' as $function$
  select x.artist_id, count(distinct x.who)::bigint
    from (
      select la.artist_id, la.user_id::text as who from public.liked_artists la where la.artist_id = any(artist_ids)
      union all
      select e.songchainn_id, e.backer_key from public.sparkz_support_extra e where e.kind = 'artist' and e.songchainn_id = any(artist_ids)
    ) x
   group by x.artist_id
$function$;

-- The two long functions are edited in place, so nothing else in them can change by accident.
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.get_song_popularity()'::regprocedure);
  if position('sparkz_support_extra' in v_def) = 0 then
    v_new := replace(v_def, 'select song_id, count(*) as likes
    from liked_songs
    group by song_id', 'select song_id, count(*) as likes
    from (select song_id from liked_songs
          union all
          select songchainn_id from sparkz_support_extra where kind = ''song'') both_places
    group by song_id');
    v_new := replace(v_new, 'select song_id from song_stream_history
  ) all_songs', 'select song_id from song_stream_history
    union
    select songchainn_id from sparkz_support_extra where kind = ''song''
  ) all_songs');
    if v_new = v_def or (length(v_new) - length(replace(v_new, 'sparkz_support_extra', ''))) / length('sparkz_support_extra') <> 2 then
      raise exception 'get_song_popularity is not the version this was written for';
    end if;
    execute v_new;
  end if;

  v_def := pg_get_functiondef('public.get_musician_leaderboard(text,integer)'::regprocedure);
  if position('sparkz_support_extra' in v_def) = 0 then
    v_new := replace(v_def, 'from public.liked_songs ls
    join public.songs s on s.id = ls.song_id', 'from (select user_id, song_id, created_at from public.liked_songs
          union all
          select gen_random_uuid(), songchainn_id, created_at from public.sparkz_support_extra where kind = ''song'') ls
    join public.songs s on s.id = ls.song_id');
    v_new := replace(v_new, 'from public.liked_artists la
    join artists a on a.artist_id = la.artist_id', 'from (select user_id, artist_id, created_at from public.liked_artists
          union all
          select gen_random_uuid(), songchainn_id, created_at from public.sparkz_support_extra where kind = ''artist'') la
    join artists a on a.artist_id = la.artist_id');
    if (length(v_new) - length(replace(v_new, 'sparkz_support_extra', ''))) / length('sparkz_support_extra') <> 2 then
      raise exception 'get_musician_leaderboard is not the version this was written for';
    end if;
    execute v_new;
  end if;
end $$;

-- 3. --------------------------------------------------------- every artist's live profile
create or replace function public.public_artist_profiles()
returns table(artist_id text, name text, image text, cover text, bio text, verified boolean,
              hearth_slug text, songs bigint, plays bigint, supporters bigint)
language sql stable security definer set search_path to 'public' as $function$
  with artists as (
    select aa.artist_id, aa.user_id, aa.is_verified, w.artist_name as paid_name
      from public.artist_accounts aa
      join auth.users u on u.id = aa.user_id
      left join public.artist_wallets w on w.owner_artist_id = aa.artist_id
     where coalesce(u.email, '') not ilike '%@songchainn.test'
       and not exists (select 1 from public.paused_artists p where lower(p.artist_id) = lower(aa.artist_id))
       and not exists (select 1 from public.page_only_artists p where lower(p.artist_id) = lower(aa.artist_id))
  ),
  music as (
    select s.id, s.artist_name, s.artist_image_url, s.created_at, coalesce(s.artist_id, w.owner_artist_id) as artist_id
      from public.songs s
      left join public.artist_wallets w on s.artist_id is null and lower(btrim(w.artist_name)) = lower(btrim(s.artist_name))
     where s.is_published
       and (s.release_at is null or s.release_at <= now())
       and (s.release_date is null or s.release_date <= current_date)
  ),
  totals as (
    select m.artist_id, count(*) as songs, coalesce(sum(p.play_count), 0) as plays
      from music m left join public.get_song_popularity() p on p.song_id = m.id
     where m.artist_id is not null
     group by m.artist_id
  ),
  people as (
    select la.artist_id, la.user_id::text as who from public.liked_artists la
    union
    select m.artist_id, ls.user_id::text from public.liked_songs ls join music m on m.id = ls.song_id
    union
    select coalesce(m.artist_id, ss.songchainn_id),
           coalesce((select uw.user_id::text from public.user_wallets uw where uw.address = ss.wallet order by uw.created_at limit 1), ss.backer_key)
      from public.sparkz_support ss left join music m on ss.kind = 'song' and m.id = ss.songchainn_id
  ),
  crowd as (select pe.artist_id, count(distinct pe.who) as supporters from people pe group by pe.artist_id)
  select a.artist_id,
         coalesce(nullif(btrim(a.paid_name), ''), nullif(btrim(latest.artist_name), ''), nullif(btrim(ap.display_name), '')),
         coalesce(case when ap.profile_picture_url like 'https://%' then ap.profile_picture_url end,
                  case when ap.avatar_url like 'https://%' then ap.avatar_url end,
                  case when latest.artist_image_url like 'https://%' then latest.artist_image_url end),
         case when ap.cover_photo_url like 'https://%' then ap.cover_photo_url end,
         nullif(btrim(ap.bio), ''),
         a.is_verified, l.hearth_slug,
         t.songs, t.plays, coalesce(c.supporters, 0)
    from artists a
    join totals t on t.artist_id = a.artist_id
    left join public.audience_profiles ap on ap.user_id = a.user_id
    left join public.sparkz_links l on l.kind = 'artist' and l.songchainn_id = a.artist_id
    left join crowd c on c.artist_id = a.artist_id
    left join lateral (
      select m.artist_name, m.artist_image_url from music m
       where m.artist_id = a.artist_id order by (m.artist_image_url like 'https://%') desc nulls last, m.created_at desc limit 1
    ) latest on true
   order by t.plays desc;
$function$;
revoke all on function public.public_artist_profiles() from public;
grant execute on function public.public_artist_profiles() to anon, authenticated, service_role;

-- 4. ------------------------------- the score a wallet earns by supporting, for Empire Builder
-- Address and score only: no name, no account. The same points as the musician board.
create or replace function public.support_scores(p_artist_id text default null)
returns table(address text, score bigint)
language sql stable security definer set search_path to 'public' as $function$
  with acts as (
    select la.user_id, null::text as wallet, 5 as points, la.artist_id from public.liked_artists la
    union all
    select ls.user_id, null, 3, public.artist_of_song(ls.song_id) from public.liked_songs ls
    union all
    select null, e.wallet, case e.kind when 'artist' then 5 else 3 end,
           case e.kind when 'artist' then e.songchainn_id else public.artist_of_song(e.songchainn_id) end
      from public.sparkz_support_extra e where e.wallet is not null
  )
  select coalesce(x.wallet, uw.address), sum(x.points)::bigint
    from acts x
    left join lateral (
      select w.address from public.user_wallets w where w.user_id = x.user_id and w.is_active order by w.last_used_at desc nulls last limit 1
    ) uw on true
   where coalesce(x.wallet, uw.address) is not null
     and (p_artist_id is null or x.artist_id = p_artist_id)
     -- Artists do not score by backing themselves.
     and not exists (select 1 from public.artist_accounts aa where aa.user_id = x.user_id and aa.artist_id = x.artist_id)
   group by 1
   order by 2 desc
   limit 5000;
$function$;
-- Not public yet: the privacy notice must first say that support can be shown next to a wallet.
revoke all on function public.support_scores(text) from public, anon, authenticated;
grant execute on function public.support_scores(text) to service_role;

-- 5. ------------------------------------------ founding artists' pictures and songs reach Sparkz
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.sparkz_pending_artists(integer)'::regprocedure);
  if position('name_match' in v_def) = 0 then
    v_new := replace(v_def, 'where s.artist_id = aa.artist_id and coalesce(btrim(s.artist_name), '''') <> ''''
    order by s.created_at desc', 'where (s.artist_id = aa.artist_id /* or name_match, founding songs */
           or (s.artist_id is null and exists (select 1 from public.artist_wallets o
                where o.owner_artist_id = aa.artist_id and lower(btrim(o.artist_name)) = lower(btrim(s.artist_name)))))
      and coalesce(btrim(s.artist_name), '''') <> ''''
    order by (s.artist_image_url like ''https://%'') desc nulls last, s.created_at desc');
    if v_new = v_def then raise exception 'sparkz_pending_artists is not the version this was written for'; end if;
    execute v_new;
  end if;

  v_def := pg_get_functiondef('public.sparkz_pending_songs(integer)'::regprocedure);
  if position('founding' in v_def) = 0 then
    v_new := replace(v_def, 'select s.id, s.title, s.artist_id,', 'select s.id, s.title, al.songchainn_id,');
    v_new := replace(v_new, 'on al.kind = ''artist'' and al.songchainn_id = s.artist_id and', 'on al.kind = ''artist'' /* founding songs match by name */
     and al.songchainn_id = coalesce(s.artist_id, (select o.owner_artist_id from public.artist_wallets o where lower(btrim(o.artist_name)) = lower(btrim(s.artist_name)) limit 1)) and');
    v_new := replace(v_new, 'lower(p.artist_id) = lower(s.artist_id)', 'lower(p.artist_id) = lower(al.songchainn_id)');
    if position('founding' in v_new) = 0 or position('al.songchainn_id,' in v_new) = 0 then
      raise exception 'sparkz_pending_songs is not the version this was written for';
    end if;
    execute v_new;
  end if;
end $$;

-- Send every artist's Hearth again: Sparkz only fills in what is missing there.
update public.sparkz_links set synced_at = null, attempts = 0
 where kind = 'artist' and not excluded and hearth_slug is not null;

-- 6. ------------------------------------------------- proved, then undone; any failure undoes all
do $$
declare v_msg text; v_before bigint; v_after bigint; v_n int; v_wallet text; v_user uuid; v_key text := repeat('a', 64); v_key2 text := repeat('b', 64);
begin
  select count(*) into v_n from public.public_artist_profiles() where name in ('FAITH','NDA','SAMMIE','Sanchy','Santana') and image like 'https://%' and songs > 0;
  if v_n <> 5 then raise exception 'check: founding profiles with picture and songs = %, expected 5', v_n; end if;
  if exists (select 1 from public.sparkz_pending_artists(50) where image is null) then raise exception 'check: an artist would be sent without a picture'; end if;
  begin
    select coalesce((select follower_count from public.get_artist_follow_counts(array['8'])), 0) into v_before;
    if not public.record_sparkz_support('artist', '8', v_key, null) then raise exception 'check: support not stored'; end if;
    if public.record_sparkz_support('artist', '8', v_key, null) then raise exception 'check: same person counted twice'; end if;
    select follower_count into v_after from public.get_artist_follow_counts(array['8']);
    if v_after <> v_before + 1 then raise exception 'check: artist count % then %', v_before, v_after; end if;

    select coalesce(max(like_count), 0) into v_before from public.get_song_popularity() where song_id = '56';
    perform public.record_sparkz_support('song', '56', v_key, null);
    select like_count into v_after from public.get_song_popularity() where song_id = '56';
    if v_after <> v_before + 1 then raise exception 'check: song count % then %', v_before, v_after; end if;

    -- Somebody who already follows here and backs on Sparkz with the same wallet counts once.
    select la.user_id, uw.address into v_user, v_wallet
      from public.liked_artists la join public.user_wallets uw on uw.user_id = la.user_id limit 1;
    if v_wallet is not null then
      declare v_artist text;
      begin
        select artist_id into v_artist from public.liked_artists where user_id = v_user limit 1;
        select follower_count into v_before from public.get_artist_follow_counts(array[v_artist]);
        perform public.record_sparkz_support('artist', v_artist, v_key2, v_wallet);
        select follower_count into v_after from public.get_artist_follow_counts(array[v_artist]);
        if v_after <> v_before then raise exception 'check: one wallet counted on both sides'; end if;
      end;
    end if;
    begin
      perform public.record_sparkz_support('song', 'no-such-song', v_key, null);
      raise exception 'check: a song that does not exist was accepted';
    exception when others then if sqlerrm <> 'No such song.' then raise; end if; end;
    perform count(*) from public.get_musician_leaderboard('week', 50);
    perform count(*) from public.support_scores(null);
    raise exception 'undo the rehearsal';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg <> 'undo the rehearsal' then raise exception '%', v_msg; end if;
  end;
end $$;

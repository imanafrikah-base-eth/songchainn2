-- The signal (what is going on at SONGCHAINN right now, for the Sparkz page) and the rule that
-- one artist has one artist coin, for good (IMan, 13 Dec 2026).

-- 1. ------------------------------------------------------ asking for the one artist coin
alter table public.artist_wallets add column if not exists coin_requested_at timestamptz;
comment on column public.artist_wallets.coin_requested_at is 'the artist asked for their artist coin; the founder reviews and signs it';

create or replace function public.request_my_artist_coin(p_cancel boolean default false)
returns text language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); v_artist text; v_row public.artist_wallets;
begin
  if v_me is null then raise exception 'Sign in first.'; end if;
  select a.artist_id into v_artist from public.artist_accounts a where a.user_id = v_me limit 1;
  if v_artist is null then raise exception 'This is for artist accounts.'; end if;
  select * into v_row from public.artist_wallets w where w.owner_artist_id = v_artist for update;
  if p_cancel then
    update public.artist_wallets set coin_requested_at = null where artist_id = v_row.artist_id;
    return 'cancelled';
  end if;
  if not public.is_adult(v_me) then raise exception 'You need to be 18 to launch a token.'; end if;
  if public.has_restriction(v_me, 'suspension') or public.has_restriction(v_me, 'ban') then
    raise exception 'Your account is restricted right now.';
  end if;
  if v_row.wallet_address is null then raise exception 'Set your payout wallet in the Studio first. Your coin pays that wallet.'; end if;
  if exists (select 1 from public.chain_tokens t where t.kind = 'artist' and t.status <> 'failed'
              and (t.ref_id = v_row.artist_id or t.artist_id in (v_row.artist_id, v_artist)))
     or exists (select 1 from public.artist_coins c where c.artist_id = v_artist and c.coin_address is not null) then
    raise exception 'You already have your artist coin. One artist has one artist coin, so a second one cannot be made.';
  end if;
  if v_row.coin_requested_at is not null then return 'already asked'; end if;
  update public.artist_wallets set coin_requested_at = now() where artist_id = v_row.artist_id;
  return 'asked';
end $function$;
revoke all on function public.request_my_artist_coin(boolean) from public, anon;
grant execute on function public.request_my_artist_coin(boolean) to authenticated;

-- 2. ------------------------------------- the database refuses a second coin, whoever asks
create or replace function public.chain_tokens_one_each()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if tg_op = 'UPDATE' and old.status in ('sent', 'live') and old.tx_hash is not null and new.tx_hash is distinct from old.tx_hash then
    raise exception '% already has a token. A second launch cannot replace it.', old.name;
  end if;
  if new.kind = 'artist' and new.status <> 'failed' and exists (
    select 1 from public.chain_tokens t
      left join public.artist_wallets a on a.artist_id = t.ref_id
      left join public.artist_wallets b on b.artist_id = new.ref_id
     where t.kind = 'artist' and t.status <> 'failed' and t.id <> new.id and t.ref_id <> new.ref_id
       and a.owner_artist_id is not null and a.owner_artist_id = b.owner_artist_id
  ) then
    raise exception 'One artist has one artist coin, and % already has theirs.', new.name;
  end if;
  return new;
end $function$;
drop trigger if exists chain_tokens_one_each on public.chain_tokens;
create trigger chain_tokens_one_each before insert or update on public.chain_tokens
  for each row execute function public.chain_tokens_one_each();

-- 3. ---------------------------------------------------------------------------- the signal
-- The list holds still all day: it counts the seven days that ended at the last midnight (CAT).
create or replace function public.daily_top_songs(p_limit integer default 10)
returns table(song_id text, plays_week bigint)
language sql stable security definer set search_path to 'public' as $function$
  with midnight as (select date_trunc('day', now() at time zone 'Africa/Johannesburg') at time zone 'Africa/Johannesburg' as t),
  week as (
    select sa.song_id, (count(*) filter (where sa.group_key is null) + count(distinct sa.group_key))::bigint as plays
      from public.song_analytics sa, midnight m
     where sa.event_type = 'play' and sa.created_at >= m.t - interval '7 days' and sa.created_at < m.t
     group by sa.song_id
  )
  select s.id, coalesce(w.plays, 0)
    from public.songs s
    left join week w on w.song_id = s.id
    left join public.get_song_popularity() p on p.song_id = s.id
   where s.is_published
     and (s.release_at is null or s.release_at <= now())
     and (s.release_date is null or s.release_date <= current_date)
     and not exists (select 1 from public.paused_artists pa where lower(pa.artist_id) = lower(s.artist_id))
   order by coalesce(w.plays, 0) desc, coalesce(p.play_count, 0) desc, s.id
   limit least(greatest(coalesce(p_limit, 10), 1), 50);
$function$;
revoke all on function public.daily_top_songs(integer) from public;
grant execute on function public.daily_top_songs(integer) to anon, authenticated, service_role;

-- What just happened, newest first. Never who did it: only the song or the artist.
create or replace function public.public_signal()
returns json language sql stable security definer set search_path to 'public' as $function$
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
    (select 'battle', null, null, coalesce(b.ended_at, b.ended_time, b.updated_at),
            case b.winner when 'A' then b.artist_a_name || ' beat ' || b.artist_b_name else b.artist_b_name || ' beat ' || b.artist_a_name end
       from public.battles b where b.status = 'ended' and b.winner in ('A', 'B') and b.hidden_at is null order by 4 desc nulls last limit 2)
  )
  select json_build_object(
    'plays_week', (select count(*) from public.song_analytics where event_type = 'play' and created_at >= now() - interval '7 days'),
    'plays_total', (select coalesce(sum(play_count), 0) from public.get_song_popularity()),
    'live_battle', (select json_build_object('a', b.artist_a_name, 'b', b.artist_b_name) from public.battles b
                     where b.status = 'live' and b.hidden_at is null order by b.updated_at desc limit 1),
    'moments', (select coalesce(json_agg(json_build_object('kind', m.kind, 'song_id', m.song_id, 'artist_id', m.artist_id, 'at', m.at, 'note', m.note) order by m.at desc), '[]')
                  from (select * from moments where at is not null order by at desc limit 14) m));
$function$;
revoke all on function public.public_signal() from public;
grant execute on function public.public_signal() to anon, authenticated, service_role;

-- 4. ------------------------------------------------- proved, then undone; any failure undoes all
do $$
declare v_msg text;
begin
  if (select count(*) from public.daily_top_songs(10)) <> 10 then raise exception 'check: the top 10 is not ten songs'; end if;
  if json_array_length(public.public_signal() -> 'moments') < 5 then raise exception 'check: no signal'; end if;
  begin
    update public.chain_tokens set tx_hash = '0x' || repeat('1', 64) where symbol = 'IMAN';
    raise exception 'check: a second launch replaced a live token';
  exception when others then get stacked diagnostics v_msg = message_text;
    if v_msg not like '%already has a token%' then raise exception '%', v_msg; end if;
  end;
  begin
    perform public.request_my_artist_coin();
    raise exception 'check: somebody signed out asked for a coin';
  exception when others then get stacked diagnostics v_msg = message_text;
    if v_msg <> 'Sign in first.' then raise exception '%', v_msg; end if;
  end;
end $$;

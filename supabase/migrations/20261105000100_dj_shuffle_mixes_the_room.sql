-- DJ $huffle takes over the Room with DJ Afrikah's ear (the local ZAO MixZ brain, afrikah.mjs):
-- the next record is picked for how it fits the one playing (Camelot key, tempo, same riddim),
-- never the same artist back to back, and every change is a planned mix move that every listener
-- hears the same way. The move overlaps the two records on the server clock, so the incoming
-- record starts at 0 on time and the outgoing one plays out under it.

create table if not exists public.song_dj_traits (
  song_id text primary key,
  bpm numeric,
  musical_key text,
  riddim text,
  updated_at timestamptz not null default now()
);
alter table public.song_dj_traits enable row level security;
drop policy if exists "dj traits are public" on public.song_dj_traits;
create policy "dj traits are public" on public.song_dj_traits for select to anon, authenticated using (true);
grant select on public.song_dj_traits to anon, authenticated;

alter table public.room_timeline
  add column if not exists mix_move text,
  add column if not exists mix_seconds numeric not null default 0,
  add column if not exists mix_why text;

-- Camelot wheel position of a key ("Am" -> 8A), null when unknown.
create or replace function public.dj_camelot(p_key text)
returns text language sql immutable set search_path = public as $$
  select case regexp_replace(regexp_replace(trim(coalesce(p_key, '')), '\s*minor$', 'm', 'i'), '\s*major$', '', 'i')
    when 'G#m' then '1A' when 'Abm' then '1A' when 'B' then '1B'
    when 'D#m' then '2A' when 'Ebm' then '2A' when 'F#' then '2B' when 'Gb' then '2B'
    when 'A#m' then '3A' when 'Bbm' then '3A' when 'C#' then '3B' when 'Db' then '3B'
    when 'Fm' then '4A' when 'G#' then '4B' when 'Ab' then '4B'
    when 'Cm' then '5A' when 'D#' then '5B' when 'Eb' then '5B'
    when 'Gm' then '6A' when 'A#' then '6B' when 'Bb' then '6B'
    when 'Dm' then '7A' when 'F' then '7B'
    when 'Am' then '8A' when 'C' then '8B'
    when 'Em' then '9A' when 'G' then '9B'
    when 'Bm' then '10A' when 'D' then '10B'
    when 'F#m' then '11A' when 'Gbm' then '11A' when 'A' then '11B'
    when 'C#m' then '12A' when 'Dbm' then '12A' when 'E' then '12B'
  end;
$$;

-- How badly two records clash, key then tempo (0 = perfect, 1 = clash each), and why.
create or replace function public.dj_key_cost(a text, b text)
returns numeric language plpgsql immutable set search_path = public as $$
declare x text := public.dj_camelot(a); y text := public.dj_camelot(b); xn int; yn int; d int;
begin
  if x is null or y is null then return 0.4; end if;
  xn := left(x, length(x) - 1)::int; yn := left(y, length(y) - 1)::int;
  d := least((xn - yn + 12) % 12, (yn - xn + 12) % 12);
  if d = 0 and right(x, 1) = right(y, 1) then return 0; end if;
  if d = 1 and right(x, 1) = right(y, 1) then return 0.05; end if;
  if d = 0 then return 0.1; end if;
  if d = 2 and right(x, 1) = right(y, 1) then return 0.35; end if;
  return 1;
end;
$$;

create or replace function public.dj_tempo_cost(a numeric, b numeric)
returns numeric language plpgsql immutable set search_path = public as $$
declare r numeric;
begin
  if a is null or b is null or a <= 0 or b <= 0 then return 0.4; end if;
  r := b / a;
  if (r > 1.94 and r < 2.06) or (r > 0.485 and r < 0.515) then return 0.1; end if;
  if abs(r - 1) <= 0.04 then return 0; end if;
  if abs(r - 1) <= 0.08 then return 0.3; end if;
  return 1;
end;
$$;

create or replace function public.dj_fit_why(a_bpm numeric, a_key text, b_bpm numeric, b_key text)
returns text language plpgsql immutable set search_path = public as $$
declare x text := public.dj_camelot(a_key); y text := public.dj_camelot(b_key); k numeric; t numeric; kw text; tw text;
begin
  k := public.dj_key_cost(a_key, b_key);
  t := public.dj_tempo_cost(a_bpm, b_bpm);
  kw := case when x is null or y is null then null
             when k = 0 then 'same key ' || x
             when k = 0.05 then x || ' to ' || y || ', next door on the wheel'
             when k = 0.1 then x || ' to ' || y || ', major and minor of one key'
             when k = 0.35 then x || ' to ' || y || ', an energy lift'
             else x || ' to ' || y end;
  tw := case when a_bpm is null or b_bpm is null then null
             else round(a_bpm) || ' to ' || round(b_bpm) || ' BPM' ||
               case when t = 0 then ', rides straight in' when t = 0.1 then ', double time'
                    when t = 0.3 then ', a tempo ride' else '' end end;
  return nullif(concat_ws('; ', kw, tw), '');
end;
$$;

create or replace function public.room_extend(p_room text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_last public.room_timeline%rowtype;
  v_start timestamptz;
  v_req public.room_song_requests%rowtype;
  v_cycle timestamptz;
  v_prev_keys text[];
  v_prev public.song_dj_traits%rowtype;
  v_new public.song_dj_traits%rowtype;
  v_song text;
  v_dur numeric;
  v_known boolean;
  v_fresh boolean;
  v_move text;
  v_secs numeric;
  v_why text;
  v_bar numeric;
  v_choices text[];
  v_k numeric;
  v_t numeric;
  v_guard integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('room_timeline:' || p_room));

  loop
    v_guard := v_guard + 1;
    exit when v_guard > 4;
    exit when (select count(*) from public.room_timeline t where t.room_id = p_room and t.ends_at > now()) >= 2;

    select * into v_last from public.room_timeline t where t.room_id = p_room order by t.starts_at desc limit 1;
    -- A room nobody kept going starts fresh now, with no mix; a short gap closes up.
    v_fresh := v_last.id is null or v_last.ends_at < now() - interval '20 seconds';
    v_start := case when v_fresh then now() else v_last.ends_at end;

    v_prev := null;
    if not v_fresh then
      select * into v_prev from public.song_dj_traits d where d.song_id = v_last.song_id;
    end if;
    v_song := null;

    -- A waiting request goes first.
    select r.* into v_req
      from public.room_song_requests r
     where r.room_id = p_room and r.status = 'queued'
     order by r.created_at
     limit 1
     for update;

    if v_req.id is not null then
      select c.duration_seconds, c.length_known into v_dur, v_known
        from public.room_catalog() c where c.song_id = v_req.song_id;
      if v_dur is null then
        -- The record left the catalogue while it waited.
        update public.room_song_requests set status = 'expired' where id = v_req.id;
        continue;
      end if;
      v_song := v_req.song_id;
    else
      -- Otherwise DJ $huffle picks: every record once a cycle, never the same artist back to
      -- back, and among those the one that mixes best out of what is playing.
      select s.cycle_started_at into v_cycle from public.room_state s where s.room_id = p_room;
      if v_cycle is null then
        insert into public.room_state (room_id) values (p_room)
        on conflict (room_id) do nothing;
        select s.cycle_started_at into v_cycle from public.room_state s where s.room_id = p_room;
      end if;

      v_prev_keys := coalesce((select c.artist_keys from public.room_catalog() c where c.song_id = v_last.song_id), '{}'::text[]);

      for attempt in 1..2 loop
        with pool as (
          select c.*
            from public.room_catalog() c
           where not exists (
                   select 1 from public.room_timeline t
                    where t.room_id = p_room and t.song_id = c.song_id
                      and (t.starts_at >= v_cycle or t.ends_at > now())
                 )
             and not exists (
                   select 1 from public.room_song_requests r
                    where r.room_id = p_room and r.status = 'queued' and r.song_id = c.song_id
                 )
        ),
        groups as (select p.lead_key, count(*) as n from pool p group by p.lead_key),
        dominant as (
          select g.lead_key from groups g
           where g.n * 2 > (select count(*) from pool) + 1
        ),
        ranked as (
          select p.song_id, p.duration_seconds, p.length_known,
                 case
                   when p.artist_keys && v_prev_keys then 2
                   when exists (select 1 from dominant) and p.lead_key not in (select d.lead_key from dominant d) then 1
                   else 0
                 end as rank,
                 case when v_prev.song_id is null then random()
                      else public.dj_key_cost(v_prev.musical_key, d.musical_key)
                         + public.dj_tempo_cost(v_prev.bpm, d.bpm)
                         - case when v_prev.riddim is not null and d.riddim = v_prev.riddim then 0.6 else 0 end
                         + random() * 0.6
                 end as cost
            from pool p
            left join public.song_dj_traits d on d.song_id = p.song_id
        )
        select r.song_id, r.duration_seconds, r.length_known into v_song, v_dur, v_known
          from ranked r
         order by r.rank, r.cost
         limit 1;

        exit when v_song is not null;
        -- Every record has played this cycle: a new cycle begins.
        update public.room_state set cycle_started_at = now() where room_id = p_room;
        v_cycle := now();
      end loop;

      exit when v_song is null; -- nothing to play at all
    end if;

    -- The move into it, DJ Afrikah's way: never the same move twice running.
    v_move := null; v_secs := 0; v_why := null;
    if not v_fresh then
      select * into v_new from public.song_dj_traits d where d.song_id = v_song;
      v_k := public.dj_key_cost(v_prev.musical_key, v_new.musical_key);
      v_t := public.dj_tempo_cost(v_prev.bpm, v_new.bpm);
      v_bar := 240 / coalesce(nullif(v_prev.bpm, 0), 120);
      if v_prev.riddim is not null and v_new.riddim = v_prev.riddim then
        v_choices := array['cut', 'blend'];
      elsif v_k <= 0.35 and v_t <= 0.3 then
        v_choices := array['blend', 'ride', 'slam', 'blend'];
      elsif v_t >= 1 then
        v_choices := array['cut', 'slam'];
      else
        v_choices := array['slam', 'ride'];
      end if;
      if array_length(array_remove(v_choices, v_last.mix_move), 1) > 0 then
        v_choices := array_remove(v_choices, v_last.mix_move);
      end if;
      v_move := v_choices[1 + floor(random() * array_length(v_choices, 1))::int];
      v_secs := round(case v_move
        when 'blend' then least(16, greatest(8, 16 * v_bar))
        when 'ride' then least(12, greatest(5, 8 * v_bar))
        when 'slam' then least(8, greatest(3, 4 * v_bar))
        else 0.5 end, 2);
      -- Never more overlap than half of either record.
      v_secs := least(v_secs, coalesce(v_last.duration_seconds, 240) / 2, v_dur / 2);
      v_why := concat_ws(': ',
        case v_move when 'blend' then 'blend' when 'ride' then 'ride it in under'
                    when 'slam' then 'drop it out, slam it in' else 'cut on the one' end,
        case when v_prev.riddim is not null and v_new.riddim = v_prev.riddim then 'same riddim, ' || initcap(v_new.riddim) || ' Riddim'
             else public.dj_fit_why(v_prev.bpm, v_prev.musical_key, v_new.bpm, v_new.musical_key) end);
      if v_last.ends_at - make_interval(secs => v_secs) < now() then
        -- No room left for the move (an admin pressed Next, or the Room was caught up): the
        -- record starts clean from its first second, never part way in.
        v_move := null; v_secs := 0; v_why := null;
        v_start := greatest(v_last.ends_at, now());
      else
        v_start := v_last.ends_at - make_interval(secs => v_secs);
      end if;
    end if;

    insert into public.room_timeline (room_id, song_id, starts_at, ends_at, duration_seconds, length_known,
                                      request_id, requested_by, requester_name, mix_move, mix_seconds, mix_why)
    values (p_room, v_song, v_start, v_start + make_interval(secs => v_dur), v_dur, v_known,
            v_req.id, v_req.requested_by, v_req.requester_name, v_move, v_secs, v_why);
    if v_req.id is not null then
      update public.room_song_requests set status = 'scheduled' where id = v_req.id;
    end if;
  end loop;

  -- The schedule only needs recent history (a cycle is under a day of play).
  if random() < 0.02 then
    delete from public.room_timeline t where t.room_id = p_room and t.ends_at < now() - interval '7 days';
    delete from public.room_song_requests r where r.created_at < now() - interval '7 days';
  end if;
end;
$function$;

create or replace function public.room_now()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_room text := 'global';
begin
  if auth.uid() is null then
    raise exception 'Sign in to join the Room.';
  end if;

  if (select count(*) from public.room_timeline t where t.room_id = v_room and t.ends_at > now()) < 2 then
    perform public.room_extend(v_room);
  end if;

  return jsonb_build_object(
    'now', clock_timestamp(),
    'entries', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.starts_at)
        from (
          select t.id, t.song_id, t.starts_at, t.ends_at, t.duration_seconds, t.length_known,
                 t.request_id, t.requested_by, t.requester_name, t.mix_move, t.mix_seconds, t.mix_why
            from public.room_timeline t
           where t.room_id = v_room and t.ends_at > now()
           order by t.starts_at
           limit 4
        ) e
    ), '[]'::jsonb),
    'waiting', coalesce((
      select jsonb_agg(to_jsonb(w) order by w.created_at)
        from (
          select r.id, r.song_id, r.requested_by, r.requester_name, r.created_at
            from public.room_song_requests r
           where r.room_id = v_room and r.status = 'queued'
           order by r.created_at
           limit 24
        ) w
    ), '[]'::jsonb)
  );
end;
$function$;

-- Proved before it goes live: a throwaway room is started, mixed and skipped, and anything
-- wrong undoes this whole migration.
do $$
declare
  v_room text := 'dj-check';
  a public.room_timeline%rowtype;
  b public.room_timeline%rowtype;
begin
  perform public.room_extend(v_room);
  select * into a from public.room_timeline t where t.room_id = v_room order by t.starts_at limit 1;
  select * into b from public.room_timeline t where t.room_id = v_room order by t.starts_at desc limit 1;
  if a.id is null or a.id = b.id then raise exception 'dj check: the room did not fill'; end if;
  if b.mix_move is null or b.mix_seconds <= 0 or abs(extract(epoch from (a.ends_at - b.starts_at)) - b.mix_seconds) > 0.05 then
    raise exception 'dj check: the mix does not overlap as planned';
  end if;
  -- What room_skip does.
  delete from public.room_timeline t where t.room_id = v_room and t.starts_at > now();
  update public.room_timeline t set ends_at = now() where t.room_id = v_room;
  perform public.room_extend(v_room);
  if not exists (select 1 from public.room_timeline t where t.room_id = v_room and t.starts_at = now() and t.mix_move is null and t.id <> a.id) then
    raise exception 'dj check: after a skip the next record does not start from the top';
  end if;
  delete from public.room_timeline t where t.room_id = v_room;
  delete from public.room_state s where s.room_id = v_room;
end $$;

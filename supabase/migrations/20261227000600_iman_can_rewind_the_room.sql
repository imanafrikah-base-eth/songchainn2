-- 27 Dec 2026, IMan: a rewind in the Room, next to Next, for him alone. The record on air
-- starts again for everyone. In its first 8 seconds, the Room goes back to the record before
-- it instead, and the one just left follows after.
create or replace function public.room_rewind()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_room text := 'global';
  v_now timestamptz;
  v_cur public.room_timeline%rowtype;
  v_prev public.room_timeline%rowtype;
  v_len numeric;
  v_known boolean;
  v_prev_len numeric;
  v_prev_known boolean;
  v_first timestamptz;
begin
  if auth.uid() is distinct from '0482bf5e-4b37-4367-a433-e213ef3cc50c'::uuid then
    raise exception 'Only IMan can rewind the Room.';
  end if;

  perform pg_advisory_xact_lock(hashtext('room_timeline:' || v_room));
  v_now := clock_timestamp();

  select * into v_cur from public.room_timeline t
   where t.room_id = v_room and t.starts_at <= v_now and t.ends_at > v_now
   order by t.starts_at desc limit 1;
  if v_cur.id is null then
    raise exception 'Nothing is playing in the Room right now.';
  end if;

  select c.duration_seconds, c.length_known into v_len, v_known
    from public.room_catalog() c where c.song_id = v_cur.song_id;
  v_len := coalesce(v_len, v_cur.duration_seconds);
  v_known := coalesce(v_known, v_cur.length_known);

  -- What was lined up is cleared; a listener's request goes back to the line, not lost.
  update public.room_song_requests r set status = 'queued'
    from public.room_timeline t
   where t.room_id = v_room and t.starts_at > v_now and t.request_id = r.id;
  delete from public.room_timeline t where t.room_id = v_room and t.starts_at > v_now;

  if v_cur.starts_at > v_now - interval '8 seconds' then
    -- The record before the first time this one came round, so tapping again keeps going back.
    select min(t.starts_at) into v_first from public.room_timeline t
     where t.room_id = v_room and t.song_id = v_cur.song_id and t.starts_at > v_now - interval '3 hours';
    select t.* into v_prev from public.room_timeline t
     where t.room_id = v_room and t.starts_at < v_first and t.song_id <> v_cur.song_id
       and exists (select 1 from public.room_catalog() c where c.song_id = t.song_id)
     order by t.starts_at desc limit 1;
  end if;

  -- Whatever is sounding, a record on its way out of a mix included, ends now.
  update public.room_timeline t
     set ends_at = v_now,
         duration_seconds = greatest(extract(epoch from (v_now - t.starts_at)), 0)
   where t.room_id = v_room and t.starts_at <= v_now and t.ends_at > v_now;

  if v_prev.id is null then
    insert into public.room_timeline (room_id, song_id, starts_at, ends_at, duration_seconds, length_known,
                                      request_id, requested_by, requester_name, mix_seconds)
    values (v_room, v_cur.song_id, v_now, v_now + make_interval(secs => v_len), v_len, v_known,
            v_cur.request_id, v_cur.requested_by, v_cur.requester_name, 0);
  else
    select c.duration_seconds, c.length_known into v_prev_len, v_prev_known
      from public.room_catalog() c where c.song_id = v_prev.song_id;
    -- It hardly played, so it leaves the history and comes after instead.
    delete from public.room_timeline t where t.id = v_cur.id;
    insert into public.room_timeline (room_id, song_id, starts_at, ends_at, duration_seconds, length_known,
                                      request_id, requested_by, requester_name, mix_seconds)
    values (v_room, v_prev.song_id, v_now, v_now + make_interval(secs => v_prev_len), v_prev_len, v_prev_known,
            v_prev.request_id, v_prev.requested_by, v_prev.requester_name, 0);
    if v_cur.requested_by is not null and v_cur.requested_by = v_prev.requested_by then
      -- One person never plays twice in a row, a rewind included: theirs waits its turn again.
      update public.room_song_requests r set status = 'queued' where r.id = v_cur.request_id;
    else
      insert into public.room_timeline (room_id, song_id, starts_at, ends_at, duration_seconds, length_known,
                                        request_id, requested_by, requester_name, mix_seconds)
      values (v_room, v_cur.song_id, v_now + make_interval(secs => v_prev_len),
              v_now + make_interval(secs => v_prev_len + v_len), v_len, v_known,
              v_cur.request_id, v_cur.requested_by, v_cur.requester_name, 0);
    end if;
  end if;

  perform public.room_extend(v_room);
  return public.room_now();
end;
$function$;

revoke all on function public.room_rewind() from public, anon;
grant execute on function public.room_rewind() to authenticated;

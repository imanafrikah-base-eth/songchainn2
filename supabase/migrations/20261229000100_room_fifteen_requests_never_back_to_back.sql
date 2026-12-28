-- IMan, 29 Dec 2026: fifteen requests in five hours for everyone, but one person's requests
-- never play back to back. After somebody's request, the next song is another listener's
-- request, or DJ $huffle's pick when nobody else is waiting; then theirs can play.
do $$
declare
  d text;
  n text;
begin
  d := pg_get_functiondef('public.request_room_song(text,text)'::regprocedure);
  n := replace(d, 'if v_used >= 10 then', 'if v_used >= 15 then');
  n := replace(n, 'That is ten requests in five hours', 'That is fifteen requests in five hours');
  if n not like '%v_used >= 15%' or n not like '%fifteen requests%' then raise exception 'request_room_song did not match'; end if;
  execute n;

  d := pg_get_functiondef('public.room_request_status()'::regprocedure);
  n := regexp_replace(d, '(from mine\)::integer,\s+)10,', '\115,');
  if n = d then raise exception 'room_request_status did not match'; end if;
  execute n;

  d := pg_get_functiondef('public.room_extend(text)'::regprocedure);
  n := replace(d, 'where r.room_id = p_room and r.status = ''queued''
     order by r.created_at',
   'where r.room_id = p_room and r.status = ''queued''
       -- Never two in a row from one person.
       and (v_fresh or v_last.requested_by is null or r.requested_by is distinct from v_last.requested_by)
     order by r.created_at');
  if n = d then raise exception 'room_extend did not match'; end if;
  execute n;
end $$;

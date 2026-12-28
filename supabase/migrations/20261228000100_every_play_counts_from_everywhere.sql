-- IMan, 28 Dec 2026: "all plays count, from everywhere". A song heard together in the
-- Room or in a battle used to count once however many people were listening. Every
-- listener's play now counts. group_key stays on the rows; only the counting changes.
do $$
declare
  r record;
  d text;
begin
  for r in
    select p.oid, p.proname from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('song_play_counts','get_today_hot_songs','daily_top_songs','artist_activity','song_activity','career_checkins')
  loop
    d := pg_get_functiondef(r.oid);
    d := replace(d, '(count(*) filter (where sa.group_key is null) + count(distinct sa.group_key))::bigint', 'count(*)::bigint');
    d := replace(d, 'select distinct on (coalesce(p.group_key, p.id::text))', 'select');
    d := replace(d, 'select distinct on (coalesce(group_key, id::text))', 'select');
    d := replace(d, 'order by coalesce(p.group_key, p.id::text), p.created_at', '');
    d := replace(d, 'order by coalesce(group_key, id::text), created_at', '');
    if d ~ 'group_key' then
      raise exception 'group_key still used in %', r.proname;
    end if;
    execute d;
  end loop;
end $$;

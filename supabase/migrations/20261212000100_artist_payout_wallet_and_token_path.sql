-- A new artist's road from a song to a token to the Main Stage (IMan, 12 Dec 2026).
-- The artist confirms their own payout wallet. Rows keep the "name:<artist>" key the battle
-- payouts and token launches already use, and now carry the real artist account they belong to.

alter table public.artist_wallets
  add column if not exists owner_artist_id text,
  add column if not exists confirmed_at timestamptz;
create unique index if not exists artist_wallets_owner_artist_id_key on public.artist_wallets (owner_artist_id);

comment on column public.artist_wallets.owner_artist_id is 'artist_accounts.artist_id (and songs.artist_id) of the artist paid here';
comment on column public.artist_wallets.confirmed_at is 'set when the artist confirmed this wallet themselves; null = set by the founder';

update public.artist_wallets w
   set owner_artist_id = a.artist_id
  from public.artist_accounts a
  join public.audience_profiles p on p.user_id = a.user_id
 where w.owner_artist_id is null and a.is_verified
   and lower(btrim(p.display_name)) = lower(btrim(w.artist_name));

create or replace function public.confirm_my_payout_wallet(p_address text)
returns public.artist_wallets
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_addr text := lower(btrim(coalesce(p_address, '')));
  v_artist text;
  v_display text;
  v_name text;
  v_row public.artist_wallets;
begin
  if v_me is null then raise exception 'Sign in first.'; end if;
  select a.artist_id into v_artist from public.artist_accounts a where a.user_id = v_me limit 1;
  if v_artist is null then raise exception 'This is for artist accounts.'; end if;
  if not public.is_adult(v_me) then raise exception 'You need to be 18 to be paid here.'; end if;
  if public.has_restriction(v_me, 'suspension') or public.has_restriction(v_me, 'ban') then
    raise exception 'Your account is restricted right now.';
  end if;
  if v_addr !~ '^0x[0-9a-f]{40}$' or v_addr ~ '^0x0{40}$' then
    raise exception 'That does not look like a wallet address.';
  end if;
  if not exists (select 1 from public.user_wallets w where w.user_id = v_me and lower(w.address) = v_addr) then
    raise exception 'Connect that wallet to your account first.';
  end if;

  select * into v_row from public.artist_wallets w where w.owner_artist_id = v_artist for update;
  if v_row.artist_id is not null then
    if lower(coalesce(v_row.wallet_address, '')) = v_addr then return v_row; end if;
    if v_row.wallet_address is not null and v_row.confirmed_at is null then
      raise exception 'The founder set your payout wallet. Message the founder to change it.';
    end if;
    update public.artist_wallets w
       set wallet_address = v_addr, confirmed_at = now(), updated_at = now()
     where w.artist_id = v_row.artist_id
    returning * into v_row;
  else
    select btrim(p.display_name) into v_display from public.audience_profiles p where p.user_id = v_me limit 1;
    -- The name as it stands on their own live records, because battles and launches use that one.
    select btrim(s.artist_name) into v_name
      from public.songs s
     where s.artist_id = v_artist and s.is_published and coalesce(btrim(s.artist_name), '') <> ''
     order by (lower(btrim(s.artist_name)) = lower(coalesce(v_display, ''))) desc, length(s.artist_name), s.created_at
     limit 1;
    if v_name is null then raise exception 'Put your first song out, then set where you get paid.'; end if;

    perform pg_advisory_xact_lock(hashtext('payout:' || lower(v_name)));
    if exists (select 1 from public.artist_wallets w where lower(btrim(w.artist_name)) = lower(v_name))
       or exists (select 1 from public.artist_accounts a join public.audience_profiles p on p.user_id = a.user_id
                   where a.artist_id <> v_artist and lower(btrim(p.display_name)) = lower(v_name))
       or exists (select 1 from public.songs s
                   where s.is_published and s.artist_id is distinct from v_artist and lower(btrim(s.artist_name)) = lower(v_name)) then
      raise exception 'Another artist here already uses the name %. Message the founder to sort it out.', v_name;
    end if;
    insert into public.artist_wallets (artist_id, artist_name, wallet_address, owner_artist_id, confirmed_at, note)
    values ('name:' || v_name, v_name, v_addr, v_artist, now(), 'confirmed by the artist')
    returning * into v_row;
  end if;

  -- So a change nobody made is noticed.
  perform public.write_notification(v_me, null, 'announcement', 'Your payout wallet is set',
    'You get paid at ' || left(v_addr, 6) || '...' || right(v_addr, 4) || '. If you did not do this, message the founder now.',
    null, jsonb_build_object('cta_path', '/studio'));
  return v_row;
end $function$;
revoke all on function public.confirm_my_payout_wallet(text) from public, anon;
grant execute on function public.confirm_my_payout_wallet(text) to authenticated;

-- Main Stage follows the account, so a changed display name neither loses nor borrows a place.
create or replace function public.battle_artist_ready(p_name text)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.artist_wallets w
      join public.artist_accounts a on a.artist_id = w.owner_artist_id and a.is_verified
     where lower(btrim(w.artist_name)) = lower(btrim(coalesce(p_name, '')))
       and coalesce(w.wallet_address, '') ~ '^0x[0-9a-fA-F]{40}$'
  );
$function$;

create or replace function public.battle_ready_artists()
returns table(artist_id text, artist_name text)
language sql
stable security definer
set search_path to 'public'
as $function$
  select a.artist_id, w.artist_name
    from public.artist_wallets w
    join public.artist_accounts a on a.artist_id = w.owner_artist_id and a.is_verified
   where coalesce(w.wallet_address, '') ~ '^0x[0-9a-fA-F]{40}$'
   order by w.artist_name;
$function$;

-- "You get a message when it is live" is kept by the database, whatever screen launched it.
create or replace function public.notify_chain_token_live()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_user uuid;
begin
  if new.status <> 'live' or new.kind not in ('artist', 'song') then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'live' then return new; end if;
  select a.user_id into v_user
    from public.artist_wallets w
    join public.artist_accounts a on a.artist_id = w.owner_artist_id
   where w.artist_id = new.artist_id;
  if v_user is not null then
    perform public.write_notification(v_user, null, 'announcement', '$' || new.symbol || ' is live',
      new.name || ' is on chain now. Your wallet owns the token and earns from its trades.',
      null, jsonb_build_object('cta_path', '/studio', 'token_address', new.token_address));
  end if;
  return new;
end $function$;
revoke all on function public.notify_chain_token_live() from public, anon, authenticated;
drop trigger if exists notify_chain_token_live_trg on public.chain_tokens;
create trigger notify_chain_token_live_trg after insert or update of status on public.chain_tokens
  for each row execute function public.notify_chain_token_live();

-- Proved on real accounts, then undone: any failure undoes this whole migration.
do $$
declare v_u uuid; v_w text; r public.artist_wallets; v_before int; v_msg text;
begin
  select count(*) into v_before from public.battle_ready_artists();
  if v_before < 11 then raise exception 'check: Main Stage lost artists (%)', v_before; end if;
  if not public.battle_artist_ready('N3M3SIS') then raise exception 'check: N3M3SIS dropped'; end if;
  begin
    select a.user_id, w.address into v_u, v_w
      from public.artist_accounts a join public.user_wallets w on w.user_id = a.user_id
     where a.artist_id = 'u-82d54bd1-d9da-4848-b319-684fdb489e3b' limit 1;
    perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
    begin
      perform public.confirm_my_payout_wallet('0x00000000000000000000000000000000000000aa');
      raise exception 'check: took a wallet that is not theirs';
    exception when others then if sqlerrm not like 'Connect that wallet%' then raise; end if; end;
    r := public.confirm_my_payout_wallet(v_w);
    if r.artist_id <> 'name:GESD1' then raise exception 'check: wrong row %', r.artist_id; end if;
    if not public.battle_artist_ready('GESD1') then raise exception 'check: GESD1 should be Main Stage ready'; end if;
    -- Somebody else cannot take a name in use.
    select a.user_id, w.address into v_u, v_w
      from public.artist_accounts a join public.user_wallets w on w.user_id = a.user_id
     where a.artist_id = 'u-567ee776-f367-43b5-b3d6-3ee4b3d65d6c' limit 1;
    update public.artist_wallets set artist_name = 'JettDigital3211' where artist_id = 'name:GESD1';
    perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
    begin
      perform public.confirm_my_payout_wallet(v_w);
      raise exception 'check: a taken name was accepted';
    exception when others then if sqlerrm not like 'Another artist here%' then raise; end if; end;
    raise exception 'undo the rehearsal';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg <> 'undo the rehearsal' then raise exception '%', v_msg; end if;
  end;
  perform set_config('request.jwt.claims', '', true);
end $$;

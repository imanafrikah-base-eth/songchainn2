-- An artist coin is asked for only by an artist with music out (IMan, 13 Dec 2026). The Studio
-- already waited for the first live song; now the database does too. Founding artists' songs
-- carry only their name, so those count by the name on their payout row.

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
  if not exists (
    select 1 from public.songs s
     where s.is_published
       and (s.release_at is null or s.release_at <= now())
       and (s.release_date is null or s.release_date <= current_date)
       and (s.owner_id = v_me or s.artist_id = v_artist
            or (s.artist_id is null and v_row.artist_name is not null
                and lower(btrim(s.artist_name)) = lower(btrim(v_row.artist_name))))
  ) then
    raise exception 'Put your first song out first. Your artist coin opens once you have music live.';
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

-- Proved as real accounts, then undone. DenaJah's songs carry only the name: they must get past
-- the song check (and stop at the one-coin rule, since they have theirs). An artist account with no
-- songs at all must stop at the song check.
do $$
declare v_msg text; v_named uuid; v_none uuid;
begin
  select user_id into v_named from public.artist_accounts where artist_id = '2';
  select aa.user_id into v_none from public.artist_accounts aa
   where aa.user_id is not null and public.is_adult(aa.user_id)
     and not exists (select 1 from public.songs s where s.owner_id = aa.user_id or s.artist_id = aa.artist_id)
     and not exists (select 1 from public.artist_wallets w where w.owner_artist_id = aa.artist_id)
   limit 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_named, 'role', 'authenticated')::text, true);
    perform public.request_my_artist_coin();
    raise exception 'check: DenaJah was allowed a second coin';
  exception when others then get stacked diagnostics v_msg = message_text;
    if v_msg not like 'You already have your artist coin%' then raise exception 'check (DenaJah): %', v_msg; end if;
  end;
  if v_none is not null then
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', v_none, 'role', 'authenticated')::text, true);
      perform public.request_my_artist_coin();
      raise exception 'check: an artist with no songs got through';
    exception when others then get stacked diagnostics v_msg = message_text;
      if v_msg not like 'Put your first song out first%' then raise exception 'check (no songs): %', v_msg; end if;
    end;
  end if;
  perform set_config('request.jwt.claims', '', true);
end $$;

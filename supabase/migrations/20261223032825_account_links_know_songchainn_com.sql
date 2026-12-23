-- Generated Farcaster logins moved to songchainn.com on 23 Dec 2026. Joining two
-- accounts reads the Farcaster id out of that address, so it accepts both.
do $$
declare f text; d text; n text;
begin
  foreach f in array array['apply_account_link','admin_apply_account_link'] loop
    d := pg_get_functiondef(('public.'||f)::regproc);
    n := replace(d, 'songchainn\.xyz$', 'songchainn\.(?:com|xyz)$');
    if n = d then raise exception '% did not change', f; end if;
    execute n;
  end loop;
end $$;

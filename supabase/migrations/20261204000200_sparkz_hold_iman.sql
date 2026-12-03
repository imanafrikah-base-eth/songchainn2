-- Hold IMan Afrikah (artist 3) out of the Sparkz mirror (IMan, 4 Dec 2026).
--
-- He already has a Hearth on Sparkz (iman-afrikah), made before SONGCHAINN mirrored
-- anyone. Mirroring him now would open a second one (iman-afrikah-2). Nobody on the
-- SONGCHAINN side has Sparkz database access to tag the existing Hearth, so he waits
-- until it is linked on Sparkz (metadata partner "songchainn", songchainn_artist_id "3").
-- Then set excluded back to false and he syncs onto the existing Hearth.
-- His songs wait too: song Sparks only go to artists already mirrored.
-- Applied via MCP. Safe to re-run.

insert into public.sparkz_links (kind, songchainn_id, excluded, last_error)
values ('artist', '3', true, 'Held: iman-afrikah already exists on Sparkz; link it there before mirroring (IMan, 4 Dec 2026)')
on conflict (kind, songchainn_id) do update set excluded = true, last_error = excluded.last_error, updated_at = now();

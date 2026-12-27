-- NDA is now N6A (artist id 4).
--
-- Payouts, battles and the Room all match this artist by name, so every row
-- that carries the name moves together in one transaction. The wallet row goes
-- first: the Main Stage trigger on battles checks it.
--
-- Left alone on purpose: file addresses that contain "NDA" (the files keep
-- their names), what people typed themselves in chat, the login email, and the
-- Sparkz hearth slug, which belongs to Sparkz.

begin;

update public.artist_wallets
   set artist_id = 'name:N6A', artist_name = 'N6A', updated_at = now()
 where artist_id = 'name:NDA' and owner_artist_id = '4';

update public.songs
   set artist_name = 'N6A'
 where artist_name = 'NDA';

update public.audience_profiles
   set display_name = 'N6A', profile_name = 'N6A'
 where user_id = (select user_id from public.artist_accounts where artist_id = '4')
   and display_name = 'NDA';

update public.room_founding_songs
   set artist_keys = array_replace(artist_keys, 'name:nda', 'name:n6a')
 where 'name:nda' = any (artist_keys);

update public.battles
   set artist_a_name = case when artist_a_name = 'NDA' then 'N6A' else artist_a_name end,
       artist_b_name = case when artist_b_name = 'NDA' then 'N6A' else artist_b_name end,
       hikulu_verdict = regexp_replace(hikulu_verdict, '\mNDA\M', 'N6A', 'g'),
       nakulu_verdict = regexp_replace(nakulu_verdict, '\mNDA\M', 'N6A', 'g')
 where artist_a_name = 'NDA' or artist_b_name = 'NDA';

-- Mo$ha's own battle announcements, and the two judges' cards.
update public.social_posts
   set content = regexp_replace(content, '\mNDA\M', 'N6A', 'g'),
       text_content = regexp_replace(text_content, '\mNDA\M', 'N6A', 'g'),
       metadata = regexp_replace(metadata::text, '\mNDA\M', 'N6A', 'g')::jsonb
 where user_id = '0e2f6d3a-8b1c-4f7e-9a5d-3c4b2a1f0e9d'
   and content ~ '\mNDA\M';

update public.room_messages
   set message = regexp_replace(message, '\mNDA\M', 'N6A', 'g')
 where user_id in ('0e2f6d3a-8b1c-4f7e-9a5d-3c4b2a1f0e9d',
                   'b0b00000-0000-4000-a000-000000000001',
                   'b0b00000-0000-4000-a000-000000000002')
   and message ~ '\mNDA\M';

commit;

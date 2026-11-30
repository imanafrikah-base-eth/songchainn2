-- Test accounts never appear on Community (1 Dec 2026).
-- A layout sweep signs up qa-*@songchainn.test accounts on production; while one
-- was signed in it showed under "Online now" and pushed the member count to 168.
-- Same function as before, plus one line on the audience_profiles branch.
CREATE OR REPLACE FUNCTION public.get_community_profiles(p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, user_id uuid, profile_name text, display_name text, username text, bio text, profile_picture_url text, avatar_url text, cover_photo_url text, location text, is_public boolean, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  (
    SELECT
      ap.id, ap.user_id,
      ap.profile_name, ap.display_name, ap.username,
      ap.bio,
      ap.profile_picture_url, ap.avatar_url, ap.cover_photo_url,
      ap.location, ap.is_public,
      ap.created_at, ap.updated_at
    FROM public.audience_profiles ap
    LEFT JOIN auth.users u ON u.id = ap.user_id
    WHERE public.is_real_name(
      COALESCE(NULLIF(btrim(ap.display_name), ''), NULLIF(btrim(ap.profile_name), '')),
      u.email
    )
      AND COALESCE(u.email, '') NOT ILIKE '%@songchainn.test'
  )
  UNION ALL
  (
    SELECT
      extensions.uuid_generate_v5('00000000-0000-0000-0000-000000000000'::uuid, ('fc-' || fp.fid::text)) AS id,
      extensions.uuid_generate_v5('00000000-0000-0000-0000-000000000000'::uuid, ('fc-' || fp.fid::text)) AS user_id,
      fp.display_name AS profile_name,
      fp.display_name,
      fp.username,
      fp.bio,
      fp.pfp_url   AS profile_picture_url,
      fp.pfp_url   AS avatar_url,
      NULL::text   AS cover_photo_url,
      fp.location,
      fp.is_public,
      fp.created_at, fp.updated_at
    FROM public.farcaster_profiles fp
    WHERE public.is_real_name(COALESCE(NULLIF(btrim(fp.display_name), ''), NULLIF(btrim(fp.username), '')))
  )
  UNION ALL
  (
    SELECT
      extensions.uuid_generate_v5('00000000-0000-0000-0000-000000000000'::uuid, ('fb-' || fbp.facebook_id)) AS id,
      extensions.uuid_generate_v5('00000000-0000-0000-0000-000000000000'::uuid, ('fb-' || fbp.facebook_id)) AS user_id,
      fbp.name        AS profile_name,
      fbp.name        AS display_name,
      NULL::text      AS username,
      fbp.bio,
      fbp.picture_url AS profile_picture_url,
      fbp.picture_url AS avatar_url,
      NULL::text      AS cover_photo_url,
      fbp.location,
      fbp.is_public,
      fbp.created_at, fbp.updated_at
    FROM public.facebook_profiles fbp
    WHERE public.is_real_name(fbp.name)
  )
  ORDER BY updated_at DESC NULLS LAST
  LIMIT  p_limit
  OFFSET p_offset
$function$;

-- The artist chooses who may post in their world. `w.slug = slug` compared the
-- column with itself, so any signed-in person passed as soon as ANY world let
-- them in. $2 is the world actually being posted to.
create or replace function public.may_post_in_world(uid uuid, slug text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.worlds w
    where w.slug = $2
      and (
        w.owner_id = $1
        or w.visitor_posts = 'everyone'
        or (w.visitor_posts = 'members'
            and exists (select 1 from public.world_citizens c
                        where c.world_slug = w.slug and c.user_id = $1))
      )
  );
$function$;

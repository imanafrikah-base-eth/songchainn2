-- Birth date, gender and age confirmation belong to their owner. They live in
-- profile_private, which only the owner (and the server) can read. The old
-- columns on audience_profiles stay so older clients keep working, but a
-- trigger moves anything written there and leaves them empty.

create table public.profile_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  date_of_birth date,
  gender text check (gender is null or gender in ('woman','man','other','unsaid')),
  age_confirmed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.profile_private enable row level security;
revoke all on public.profile_private from public, anon, authenticated;
grant select on public.profile_private to authenticated;
grant all on public.profile_private to service_role;
create policy profile_private_read_own on public.profile_private
  for select to authenticated using (user_id = (select auth.uid()));

insert into public.profile_private (user_id, date_of_birth, gender, age_confirmed_at)
select user_id, date_of_birth, gender, age_confirmed_at from public.audience_profiles
where date_of_birth is not null or gender is not null or age_confirmed_at is not null;

create function public.keep_private_details_private() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.date_of_birth is not null or new.gender is not null or new.age_confirmed_at is not null then
    if auth.uid() is null or auth.uid() = new.user_id then
      insert into public.profile_private as p (user_id, date_of_birth, gender, age_confirmed_at)
      values (new.user_id, new.date_of_birth, new.gender, new.age_confirmed_at)
      on conflict (user_id) do update set
        date_of_birth = coalesce(excluded.date_of_birth, p.date_of_birth),
        gender = coalesce(excluded.gender, p.gender),
        age_confirmed_at = coalesce(excluded.age_confirmed_at, p.age_confirmed_at),
        updated_at = now();
    end if;
    new.date_of_birth := null;
    new.gender := null;
    new.age_confirmed_at := null;
  end if;
  return new;
end $$;
revoke all on function public.keep_private_details_private() from public, anon, authenticated;

create or replace function public.user_age(uid uuid) returns integer
language sql stable security definer set search_path to 'public' as $$
  select case when p.date_of_birth is null then null
    else date_part('year', age(p.date_of_birth))::integer end
  from public.profile_private p where p.user_id = uid limit 1;
$$;

-- updated_at doubles as "last seen", so clearing must not touch it.
alter table public.audience_profiles disable trigger trg_audience_profiles_updated_at;
update public.audience_profiles set date_of_birth = null, gender = null, age_confirmed_at = null
where date_of_birth is not null or gender is not null or age_confirmed_at is not null;
alter table public.audience_profiles enable trigger trg_audience_profiles_updated_at;

create trigger keep_private_details_private_trg before insert or update on public.audience_profiles
for each row execute function public.keep_private_details_private();

-- Confiauto Territórios Serra: shared accounts and field action reports.
-- Run in Supabase SQL Editor after creating a project.

create type public.app_role as enum ('admin', 'supervisor', 'consultant');

create table public.teams (
  id text primary key,
  name text not null,
  color text not null,
  supervisor_id uuid references auth.users(id) on delete cascade,
  consultants text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.app_role not null default 'supervisor',
  team_id text references public.teams(id) on delete set null,
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.action_reports (
  id uuid primary key default gen_random_uuid(),
  supervisor_id uuid not null references public.profiles(user_id) on delete cascade,
  area_id text not null,
  area_name text not null,
  action_date date not null,
  consultants text[] not null default '{}',
  contracts_target integer check (contracts_target >= 0),
  quotes_target integer check (quotes_target >= 0),
  action_plan text,
  observation text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supervisor_id, area_id, action_date)
);

create index action_reports_area_date_idx on public.action_reports (area_id, action_date desc);
create index action_reports_supervisor_date_idx on public.action_reports (supervisor_id, action_date desc);

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  );
$$;


alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.action_reports enable row level security;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, avatar_path, updated_at) on public.profiles to authenticated;
-- Role assignment is restricted; self-registration is forced to supervisor by the database trigger below.
grant select on public.teams to authenticated;
grant insert, update, delete on public.teams to authenticated;
grant select, insert, update, delete on public.action_reports to authenticated;

create policy "Signed in users can view sales teams"
on public.teams for select to authenticated
using (true);

create policy "Admins manage sales teams"
on public.teams for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Users can view own profile and admins can view all profiles"
on public.profiles for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Users update their own profile or admins update any profile"
on public.profiles for update to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()))
with check (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Admins see all reports; supervisors see their own"
on public.action_reports for select to authenticated
using (supervisor_id = (select auth.uid()) or (select public.is_admin()));

create policy "Supervisors insert their own action reports"
on public.action_reports for insert to authenticated
with check (
  supervisor_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.role = 'supervisor')
);

create policy "Owners or admins update action reports"
on public.action_reports for update to authenticated
using (supervisor_id = (select auth.uid()) or (select public.is_admin()))
with check (supervisor_id = (select auth.uid()) or (select public.is_admin()));

create policy "Owners or admins delete action reports"
on public.action_reports for delete to authenticated
using (supervisor_id = (select auth.uid()) or (select public.is_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "Authenticated users upload their profile photo"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Authenticated users update their profile photo"
on storage.objects for update to authenticated
using (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Admins delete any profile photo; users delete their own"
on storage.objects for delete to authenticated
using (
  bucket_id = 'profile-photos'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
);

create policy "Signed in users can view profile photos"
on storage.objects for select to authenticated
using (bucket_id = 'profile-photos');

-- Create the initial manager account in Supabase Auth, then assign role=admin
-- in public.profiles. Supervisors can self-register and create their own team.

-- Enable live dashboard updates for report inserts and edits.
alter publication supabase_realtime add table public.action_reports;


-- Daily supervisor commitments and staff-only access.
-- Supervisor-only access and daily planning fields for action reports.
alter table public.action_reports
  add column if not exists contracts_target integer check (contracts_target >= 0),
  add column if not exists quotes_target integer check (quotes_target >= 0),
  add column if not exists action_plan text;

-- Remove the public consultant account creation flow.
drop trigger if exists on_public_consultant_signup on auth.users;
drop function if exists public.create_public_consultant_profile();
drop policy if exists "Consultants insert their own action reports" on public.action_reports;

-- SECURITY DEFINER helpers let policies check roles without recursive RLS reads.
create or replace function public.has_staff_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role in ('admin','supervisor'));
$$;
revoke all on function public.has_staff_access() from public, anon;
grant execute on function public.has_staff_access() to authenticated;

-- Replace broad authenticated-user policies with manager/supervisor access.
drop policy if exists "Signed in users can view sales teams" on public.teams;
drop policy if exists "Staff can view sales teams" on public.teams;
create policy "Staff can view sales teams" on public.teams for select to authenticated
using ((select public.has_staff_access()));

drop policy if exists "Users can view own profile and admins can view all profiles" on public.profiles;
drop policy if exists "Staff can view profiles" on public.profiles;
create policy "Staff can view profiles" on public.profiles for select to authenticated
using ((select public.has_staff_access()) and (user_id = (select auth.uid()) or (select public.is_admin())));

drop policy if exists "Users update their own profile or admins update any profile" on public.profiles;
drop policy if exists "Staff update own profile or admins update any profile" on public.profiles;
create policy "Staff update own profile or admins update any profile" on public.profiles for update to authenticated
using ((select public.has_staff_access()) and (user_id = (select auth.uid()) or (select public.is_admin())))
with check ((select public.has_staff_access()) and (user_id = (select auth.uid()) or (select public.is_admin())));

drop policy if exists "Admins see all reports; supervisors see their own" on public.action_reports;
drop policy if exists "Admins and supervisors see reports" on public.action_reports;
create policy "Admins and supervisors see reports" on public.action_reports for select to authenticated
using ((select public.has_staff_access()) and (supervisor_id = (select auth.uid()) or (select public.is_admin())));

drop policy if exists "Supervisors insert their own action reports" on public.action_reports;
create policy "Supervisors insert their own action reports" on public.action_reports for insert to authenticated
with check (supervisor_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.role = 'supervisor'));

drop policy if exists "Owners or admins update action reports" on public.action_reports;
drop policy if exists "Staff owners or admins update action reports" on public.action_reports;
create policy "Staff owners or admins update action reports" on public.action_reports for update to authenticated
using ((select public.has_staff_access()) and (supervisor_id = (select auth.uid()) or (select public.is_admin())))
with check ((select public.has_staff_access()) and (supervisor_id = (select auth.uid()) or (select public.is_admin())));

drop policy if exists "Owners or admins delete action reports" on public.action_reports;
drop policy if exists "Staff owners or admins delete action reports" on public.action_reports;
create policy "Staff owners or admins delete action reports" on public.action_reports for delete to authenticated
using ((select public.has_staff_access()) and (supervisor_id = (select auth.uid()) or (select public.is_admin())));

-- Keep private profile photos available only to manager/supervisors.
drop policy if exists "Authenticated users upload their profile photo" on storage.objects;
drop policy if exists "Staff upload their profile photo" on storage.objects;
create policy "Staff upload their profile photo" on storage.objects for insert to authenticated
with check (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.has_staff_access()));

drop policy if exists "Authenticated users update their profile photo" on storage.objects;
drop policy if exists "Staff update their profile photo" on storage.objects;
create policy "Staff update their profile photo" on storage.objects for update to authenticated
using (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.has_staff_access()))
with check (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.has_staff_access()));

drop policy if exists "Admins delete any profile photo; users delete their own" on storage.objects;
drop policy if exists "Staff delete profile photos" on storage.objects;
create policy "Staff delete profile photos" on storage.objects for delete to authenticated
using (bucket_id = 'profile-photos' and (select public.has_staff_access()) and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));

drop policy if exists "Signed in users can view profile photos" on storage.objects;
drop policy if exists "Staff can view profile photos" on storage.objects;
create policy "Staff can view profile photos" on storage.objects for select to authenticated
using (bucket_id = 'profile-photos' and (select public.has_staff_access()));

-- Fresh supervisor accounts create their own team; clear old records only once.
create table if not exists public.confiauto_reset_marker (id integer primary key check (id=1));
revoke all on public.confiauto_reset_marker from public, anon, authenticated;
alter table public.confiauto_reset_marker enable row level security;
do $$
begin
  if not exists(select 1 from public.confiauto_reset_marker where id=1) then
    delete from public.action_reports;
    delete from public.teams;
    insert into public.confiauto_reset_marker(id) values(1);
  end if;
end;
$$;

-- Turn and action type captured for new individual consultant commitments.
alter table public.action_reports
  add column if not exists action_shift text,
  add column if not exists action_type text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.action_reports'::regclass
      and conname = 'action_reports_action_shift_check'
  ) then
    alter table public.action_reports
      add constraint action_reports_action_shift_check
      check (action_shift is null or action_shift in ('Manhã', 'Tarde'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.action_reports'::regclass
      and conname = 'action_reports_action_type_check'
  ) then
    alter table public.action_reports
      add constraint action_reports_action_type_check
      check (action_type is null or action_type in (
        'Gestão', 'Prospecção Porta a Porta', 'Escritório / Funil de Vendas',
        'Prospecção Digital', 'Ação Externa', 'Parcerias', 'Plantão', 'Outros'
      ));
  end if;
end;
$$;
alter table public.teams add column if not exists supervisor_id uuid references auth.users(id) on delete cascade;
alter table public.teams add column if not exists consultants text[] not null default '{}';
create unique index if not exists teams_one_team_per_supervisor on public.teams(supervisor_id) where supervisor_id is not null;

create or replace function public.create_self_registered_supervisor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_name text := nullif(trim(new.raw_user_meta_data->>'full_name'), '');
  v_team_name text := nullif(trim(new.raw_user_meta_data->>'team_name'), '');
  v_team_id text := 'team-' || replace(new.id::text, '-', '');
  v_color text;
begin
  if new.raw_user_meta_data->>'signup_source' is distinct from 'self-service' then return new; end if;
  if v_name is null or v_team_name is null then raise exception 'Nome e nome da equipe são obrigatórios.'; end if;
  v_color := (array['#2563eb','#e11d48','#059669','#7c3aed','#ea580c','#0891b2','#a16207','#db2777','#4d7c0f','#475569'])[(get_byte(uuid_send(new.id),0) % 10)+1];
  insert into public.teams(id,name,color,supervisor_id) values(v_team_id,left(v_team_name,36),v_color,new.id);
  insert into public.profiles(user_id,full_name,role,team_id) values(new.id,left(v_name,100),'supervisor',v_team_id);
  return new;
end;
$$;
revoke all on function public.create_self_registered_supervisor() from public, anon, authenticated;
drop trigger if exists create_self_registered_supervisor on auth.users;
create trigger create_self_registered_supervisor after insert on auth.users for each row execute function public.create_self_registered_supervisor();

create or replace function public.create_supervisor_team(p_name text, p_color text, p_consultants text[] default '{}')
returns public.teams language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_team public.teams;
  v_id text := 'team-' || replace(auth.uid()::text, '-', '');
begin
  if v_user is null or not exists(select 1 from public.profiles p where p.user_id=v_user and p.role='supervisor') then raise exception 'Somente supervisores podem criar uma equipe.'; end if;
  if exists(select 1 from public.profiles p where p.user_id=v_user and p.team_id is not null) then raise exception 'Este supervisor já possui uma equipe.'; end if;
  if nullif(trim(p_name),'') is null then raise exception 'Informe o nome da equipe.'; end if;
  insert into public.teams(id,name,color,supervisor_id,consultants) values(v_id,left(trim(p_name),36),p_color,v_user,coalesce(p_consultants,'{}')) returning * into v_team;
  update public.profiles set team_id=v_team.id,updated_at=now() where user_id=v_user;
  return v_team;
end;
$$;
revoke all on function public.create_supervisor_team(text,text,text[]) from public, anon;
grant execute on function public.create_supervisor_team(text,text,text[]) to authenticated;

drop policy if exists "Staff can view sales teams" on public.teams;
drop policy if exists "Admins manage sales teams" on public.teams;
drop policy if exists "Supervisors view own team and admins view all" on public.teams;
create policy "Supervisors view own team and admins view all" on public.teams for select to authenticated
using ((select public.is_admin()) or supervisor_id=(select auth.uid()));
drop policy if exists "Supervisors edit own team" on public.teams;
create policy "Supervisors edit own team" on public.teams for update to authenticated
using (supervisor_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.role='supervisor'))
with check (supervisor_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.role='supervisor'));

-- Let one supervisor submit a separate daily commitment for each consultant
-- and let managers assign multiple teams to the same mapped area.

alter table public.action_reports
  add column if not exists team_id text references public.teams(id) on delete set null,
  add column if not exists consultant_name text;

alter table public.action_reports
  drop constraint if exists action_reports_supervisor_id_area_id_action_date_key;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.action_reports'::regclass
      and conname = 'action_reports_individual_commitment_key'
  ) then
    alter table public.action_reports
      add constraint action_reports_individual_commitment_key
      unique (supervisor_id, team_id, consultant_name, area_id, action_date);
  end if;
end;
$$;

create index if not exists action_reports_team_date_idx
  on public.action_reports (team_id, action_date desc);

drop policy if exists "Supervisors insert their own action reports" on public.action_reports;
create policy "Supervisors insert their own individual commitments"
on public.action_reports for insert to authenticated
with check (
  supervisor_id = (select auth.uid())
  and consultant_name is not null
  and team_id is not null
  and exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'supervisor'
  )
  and exists (
    select 1 from public.teams t
    where t.id = team_id and t.supervisor_id = (select auth.uid())
  )
);

drop policy if exists "Staff owners or admins update action reports" on public.action_reports;
create policy "Staff owners or admins update individual commitments"
on public.action_reports for update to authenticated
using (
  (select public.is_admin())
  or (supervisor_id = (select auth.uid()) and (select public.has_staff_access()))
)
with check (
  (select public.is_admin())
  or (
    supervisor_id = (select auth.uid())
    and team_id is not null
    and exists (
      select 1 from public.teams t
      where t.id = team_id and t.supervisor_id = (select auth.uid())
    )
  )
);

create table if not exists public.area_team_assignments (
  area_id text not null,
  area_name text not null,
  team_id text not null references public.teams(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (area_id, team_id)
);

create index if not exists area_team_assignments_team_idx
  on public.area_team_assignments (team_id, area_id);

alter table public.area_team_assignments enable row level security;
grant select, insert, delete on public.area_team_assignments to authenticated;

drop policy if exists "Staff can view their area team assignments" on public.area_team_assignments;
create policy "Staff can view their area team assignments"
on public.area_team_assignments for select to authenticated
using (
  (select public.is_admin())
  or exists (
    select 1 from public.teams t
    where t.id = team_id and t.supervisor_id = (select auth.uid())
  )
);

drop policy if exists "Admins manage area team assignments" on public.area_team_assignments;
create policy "Admins manage area team assignments"
on public.area_team_assignments for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'area_team_assignments'
    ) then
    alter publication supabase_realtime add table public.area_team_assignments;
  end if;
end;
$$;

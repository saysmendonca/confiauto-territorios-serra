-- Remove legacy teams and reports once, at the manager’s request. A marker
-- makes a retry safe after the new team workflow has started.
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

alter table public.teams
  add column if not exists supervisor_id uuid references auth.users(id) on delete cascade,
  add column if not exists consultants text[] not null default '{}';

create unique index if not exists teams_one_team_per_supervisor
  on public.teams(supervisor_id) where supervisor_id is not null;

-- A public signup can only create a supervisor account and its own team.
create or replace function public.create_self_registered_supervisor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(trim(new.raw_user_meta_data->>'full_name'), '');
  v_team_name text := nullif(trim(new.raw_user_meta_data->>'team_name'), '');
  v_team_id text := 'team-' || replace(new.id::text, '-', '');
  v_color text;
begin
  if new.raw_user_meta_data->>'signup_source' is distinct from 'self-service' then
    return new;
  end if;
  if v_name is null or v_team_name is null then
    raise exception 'Nome e nome da equipe são obrigatórios.';
  end if;
  v_color := (array['#2563eb','#e11d48','#059669','#7c3aed','#ea580c','#0891b2','#a16207','#db2777','#4d7c0f','#475569'])[(get_byte(uuid_send(new.id),0) % 10)+1];
  insert into public.teams(id,name,color,supervisor_id)
    values(v_team_id,left(v_team_name,36),v_color,new.id);
  insert into public.profiles(user_id,full_name,role,team_id)
    values(new.id,left(v_name,100),'supervisor',v_team_id);
  return new;
end;
$$;
revoke all on function public.create_self_registered_supervisor() from public, anon, authenticated;
drop trigger if exists create_self_registered_supervisor on auth.users;
create trigger create_self_registered_supervisor
after insert on auth.users
for each row execute function public.create_self_registered_supervisor();

-- Existing supervisors whose teams were cleared can create their first team.
create or replace function public.create_supervisor_team(p_name text, p_color text, p_consultants text[] default '{}')
returns public.teams
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_team public.teams;
  v_id text := 'team-' || replace(auth.uid()::text, '-', '');
begin
  if v_user is null or not exists(select 1 from public.profiles p where p.user_id=v_user and p.role='supervisor') then
    raise exception 'Somente supervisores podem criar uma equipe.';
  end if;
  if exists(select 1 from public.profiles p where p.user_id=v_user and p.team_id is not null) then
    raise exception 'Este supervisor já possui uma equipe.';
  end if;
  if nullif(trim(p_name),'') is null then raise exception 'Informe o nome da equipe.'; end if;
  insert into public.teams(id,name,color,supervisor_id,consultants)
    values(v_id,left(trim(p_name),36),p_color,v_user,coalesce(p_consultants,'{}'))
    returning * into v_team;
  update public.profiles set team_id=v_team.id,updated_at=now() where user_id=v_user;
  return v_team;
end;
$$;
revoke all on function public.create_supervisor_team(text,text,text[]) from public, anon;
grant execute on function public.create_supervisor_team(text,text,text[]) to authenticated;

-- Managers see every team; a supervisor sees and edits only their own team.
drop policy if exists "Staff can view sales teams" on public.teams;
drop policy if exists "Supervisors view own team and admins view all" on public.teams;
create policy "Supervisors view own team and admins view all" on public.teams for select to authenticated
using ((select public.is_admin()) or supervisor_id=(select auth.uid()));

drop policy if exists "Admins manage sales teams" on public.teams;
drop policy if exists "Supervisors edit own team" on public.teams;
create policy "Supervisors edit own team" on public.teams for update to authenticated
using (supervisor_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.role='supervisor'))
with check (supervisor_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.role='supervisor'));

-- Public signup remains enabled, but every self-service account is forced to supervisor by the auth trigger above.

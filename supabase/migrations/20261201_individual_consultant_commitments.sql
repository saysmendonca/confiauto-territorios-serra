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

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

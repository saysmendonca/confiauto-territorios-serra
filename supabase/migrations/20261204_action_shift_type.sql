-- Store the shift and type of action for each individual consultant commitment.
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

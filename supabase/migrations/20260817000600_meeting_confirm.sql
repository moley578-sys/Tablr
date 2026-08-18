-- Meeting time confirmation: pending until admin confirms or denies.
-- Safe to re-run.

alter table public.appointments
  drop constraint if exists appointments_status_check;

alter table public.appointments
  add constraint appointments_status_check
  check (status in ('pending', 'scheduled', 'completed', 'cancelled', 'no_show'));

drop index if exists public.appointments_slot_unique;
create unique index if not exists appointments_slot_unique
  on public.appointments (scheduled_at)
  where status in ('pending', 'scheduled');

create or replace function public.book_appointment(
  p_project_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes integer default 30
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_name text;
  v_status text;
  v_appointment_id uuid;
begin
  select owner_id, restaurant_name, status
    into v_owner, v_name, v_status
    from public.projects
   where id = p_project_id;

  if v_owner is null then
    raise exception 'project_not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status not in ('generated', 'preview', 'customer_review') then
    raise exception 'invalid_project_status';
  end if;

  if exists (
    select 1 from public.appointments
     where project_id = p_project_id
       and status in ('pending', 'scheduled')
  ) then
    raise exception 'already_booked';
  end if;

  if exists (
    select 1 from public.appointments
     where scheduled_at = p_scheduled_at
       and status in ('pending', 'scheduled')
  ) then
    raise exception 'slot_taken';
  end if;

  insert into public.appointments (
    project_id, owner_id, restaurant_name, scheduled_at, duration_minutes, status
  ) values (
    p_project_id, v_owner, v_name, p_scheduled_at, p_duration_minutes, 'pending'
  )
  returning id into v_appointment_id;

  update public.projects
     set status = 'appointment_scheduled',
         updated_at = now()
   where id = p_project_id;

  return v_appointment_id;
end;
$$;

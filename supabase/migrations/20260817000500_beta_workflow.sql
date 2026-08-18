-- Tablr beta workflow — appointments, extended statuses, cash payments, GitHub repos.
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Extend project lifecycle statuses
-- ---------------------------------------------------------------------------
alter table public.projects drop constraint if exists projects_status_check;

alter table public.projects
  add constraint projects_status_check
  check (status in (
    -- legacy (kept for backward compatibility)
    'draft', 'generating', 'preview', 'awaiting_payment', 'paid', 'deployed', 'archived',
    -- beta workflow
    'generated', 'customer_review', 'appointment_scheduled', 'admin_review',
    'approved', 'payment_pending', 'payment_verified', 'setup', 'live',
    'changes_requested', 'rejected'
  ));

alter table public.projects
  add column if not exists setup_unlocked boolean not null default false,
  add column if not exists beta_customer_number integer,
  add column if not exists beta_zero_fee boolean not null default false,
  add column if not exists admin_review_notes text,
  add column if not exists github_repository_id bigint,
  add column if not exists github_repository_name text,
  add column if not exists github_repository_owner text,
  add column if not exists github_repository_url text,
  add column if not exists github_last_synced_at timestamptz;

-- ---------------------------------------------------------------------------
-- Extend build purchases for manual cash beta
-- ---------------------------------------------------------------------------
alter table public.build_purchases
  add column if not exists payment_method text not null default 'cash'
    check (payment_method in ('cash', 'stripe', 'other')),
  add column if not exists beta_customer boolean not null default true,
  add column if not exists payment_verified_at timestamptz,
  add column if not exists payment_verified_by uuid references public.profiles (id),
  add column if not exists setup_unlocked boolean not null default false;

-- ---------------------------------------------------------------------------
-- Appointments (linked to projects — no separate calendar DB)
-- ---------------------------------------------------------------------------
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  restaurant_name text,
  scheduled_at timestamptz not null,
  duration_minutes integer not null default 30,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'completed', 'cancelled', 'no_show')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists appointments_project_idx on public.appointments (project_id);
create index if not exists appointments_owner_idx on public.appointments (owner_id);
create index if not exists appointments_scheduled_idx on public.appointments (scheduled_at);

-- Prevent double-booking: one active appointment per slot.
create unique index if not exists appointments_slot_unique
  on public.appointments (scheduled_at)
  where status = 'scheduled';

alter table public.appointments enable row level security;

drop policy if exists "appointments_select_own" on public.appointments;
create policy "appointments_select_own"
  on public.appointments for select
  using (auth.uid() = owner_id);

drop policy if exists "appointments_insert_own" on public.appointments;
create policy "appointments_insert_own"
  on public.appointments for insert
  with check (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- In-app notifications (no external provider)
-- ---------------------------------------------------------------------------
create table if not exists public.project_notifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists project_notifications_owner_idx
  on public.project_notifications (owner_id, created_at desc);

alter table public.project_notifications enable row level security;

drop policy if exists "notifications_select_own" on public.project_notifications;
create policy "notifications_select_own"
  on public.project_notifications for select
  using (auth.uid() = owner_id);

drop policy if exists "notifications_update_own" on public.project_notifications;
create policy "notifications_update_own"
  on public.project_notifications for update
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Admin helper
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_platform_admin from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

-- ---------------------------------------------------------------------------
-- Admin RLS — platform admins can read/update all operational tables
-- ---------------------------------------------------------------------------
drop policy if exists "projects_select_admin" on public.projects;
create policy "projects_select_admin"
  on public.projects for select
  using (public.is_platform_admin());

drop policy if exists "projects_update_admin" on public.projects;
create policy "projects_update_admin"
  on public.projects for update
  using (public.is_platform_admin());

drop policy if exists "jobs_select_admin" on public.jobs;
create policy "jobs_select_admin"
  on public.jobs for select
  using (public.is_platform_admin());

drop policy if exists "jobs_update_admin" on public.jobs;
create policy "jobs_update_admin"
  on public.jobs for update
  using (public.is_platform_admin());

drop policy if exists "artifacts_select_admin" on public.artifacts;
create policy "artifacts_select_admin"
  on public.artifacts for select
  using (public.is_platform_admin());

drop policy if exists "build_purchases_select_admin" on public.build_purchases;
create policy "build_purchases_select_admin"
  on public.build_purchases for select
  using (public.is_platform_admin());

drop policy if exists "build_purchases_update_admin" on public.build_purchases;
create policy "build_purchases_update_admin"
  on public.build_purchases for update
  using (public.is_platform_admin());

drop policy if exists "appointments_select_admin" on public.appointments;
create policy "appointments_select_admin"
  on public.appointments for select
  using (public.is_platform_admin());

drop policy if exists "appointments_update_admin" on public.appointments;
create policy "appointments_update_admin"
  on public.appointments for update
  using (public.is_platform_admin());

drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin"
  on public.profiles for select
  using (public.is_platform_admin());

-- Customers can insert notifications for themselves (server uses service role).
drop policy if exists "notifications_insert_service" on public.project_notifications;
create policy "notifications_insert_own" on public.project_notifications
  for insert with check (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Atomic appointment booking (prevents double-booking server-side)
-- ---------------------------------------------------------------------------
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

  -- Slot must still be free.
  if exists (
    select 1 from public.appointments
     where scheduled_at = p_scheduled_at
       and status = 'scheduled'
  ) then
    raise exception 'slot_taken';
  end if;

  insert into public.appointments (
    project_id, owner_id, restaurant_name, scheduled_at, duration_minutes
  ) values (
    p_project_id, v_owner, v_name, p_scheduled_at, p_duration_minutes
  )
  returning id into v_appointment_id;

  update public.projects
     set status = 'appointment_scheduled',
         updated_at = now()
   where id = p_project_id;

  return v_appointment_id;
end;
$$;

drop trigger if exists appointments_updated_at on public.appointments;
create trigger appointments_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

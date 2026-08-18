-- Tablr — roles, team access, and orders.
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Platform admin flag (yoboidlee2 is the first admin)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists is_platform_admin boolean not null default false;

-- ---------------------------------------------------------------------------
-- Team members — owners invite staff by Google email
-- ---------------------------------------------------------------------------
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  -- the restaurant owner who sent the invite
  owner_id uuid not null references public.profiles (id) on delete cascade,
  invited_email text not null,
  -- filled in when the invited person first signs in with Google
  member_id uuid references public.profiles (id) on delete set null,
  role text not null default 'staff'
    check (role in ('owner', 'manager', 'staff')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, invited_email)
);

create index if not exists team_members_project_idx on public.team_members (project_id);
create index if not exists team_members_email_idx on public.team_members (lower(invited_email));
create index if not exists team_members_member_idx on public.team_members (member_id);

alter table public.team_members enable row level security;

-- Link an invite to a profile the first time that email signs in.
create or replace function public.claim_team_invites()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.team_members
     set member_id = new.id,
         status = case when status = 'invited' then 'active' else status end,
         updated_at = now()
   where member_id is null
     and lower(invited_email) = lower(new.email);
  return new;
end;
$$;

drop trigger if exists on_profile_created_claim_invites on public.profiles;
create trigger on_profile_created_claim_invites
  after insert on public.profiles
  for each row execute function public.claim_team_invites();

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------

/** True when the caller owns the project. */
create or replace function public.is_project_owner(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
     where p.id = p_project
       and p.owner_id = auth.uid()
  );
$$;

/** True when the caller owns the project or is an active member of it. */
create or replace function public.has_project_access(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_project_owner(p_project)
      or exists (
        select 1 from public.team_members m
         where m.project_id = p_project
           and m.member_id = auth.uid()
           and m.status = 'active'
      );
$$;

/** Caller's role on a project: owner | manager | staff | null. */
create or replace function public.project_role(p_project uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_project_owner(p_project) then 'owner'
    else (
      select m.role from public.team_members m
       where m.project_id = p_project
         and m.member_id = auth.uid()
         and m.status = 'active'
       limit 1
    )
  end;
$$;

-- Team member policies: owners manage; members can see their own row only.
drop policy if exists "team_select_owner_or_self" on public.team_members;
create policy "team_select_owner_or_self"
  on public.team_members for select
  using (auth.uid() = owner_id or auth.uid() = member_id);

drop policy if exists "team_insert_owner" on public.team_members;
create policy "team_insert_owner"
  on public.team_members for insert
  with check (auth.uid() = owner_id and public.is_project_owner(project_id));

drop policy if exists "team_update_owner" on public.team_members;
create policy "team_update_owner"
  on public.team_members for update
  using (auth.uid() = owner_id);

drop policy if exists "team_delete_owner" on public.team_members;
create policy "team_delete_owner"
  on public.team_members for delete
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Widen project / job / artifact reads to invited team members
-- ---------------------------------------------------------------------------
drop policy if exists "projects_select_own" on public.projects;
create policy "projects_select_own"
  on public.projects for select
  using (auth.uid() = owner_id or public.has_project_access(id));

drop policy if exists "jobs_select_own" on public.jobs;
create policy "jobs_select_own"
  on public.jobs for select
  using (auth.uid() = owner_id or public.has_project_access(project_id));

-- ---------------------------------------------------------------------------
-- Orders placed on a generated restaurant site
-- ---------------------------------------------------------------------------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  order_number serial,
  customer_name text,
  customer_phone text,
  fulfillment text not null default 'pickup'
    check (fulfillment in ('pickup', 'delivery', 'dine_in')),
  status text not null default 'new'
    check (status in ('new', 'accepted', 'preparing', 'ready', 'completed', 'cancelled')),
  subtotal_cents integer not null default 0,
  tax_cents integer not null default 0,
  total_cents integer not null default 0,
  platform_fee_cents integer not null default 0,
  stripe_payment_intent text,
  notes text,
  placed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists orders_project_placed_idx
  on public.orders (project_id, placed_at desc);
create index if not exists orders_status_idx on public.orders (project_id, status);

alter table public.orders enable row level security;

-- Everyone with project access can read orders (staff need the queue).
drop policy if exists "orders_select_team" on public.orders;
create policy "orders_select_team"
  on public.orders for select
  using (public.has_project_access(project_id));

-- Owners and managers can advance order status; staff cannot edit.
drop policy if exists "orders_update_manager" on public.orders;
create policy "orders_update_manager"
  on public.orders for update
  using (public.project_role(project_id) in ('owner', 'manager'));

drop policy if exists "orders_insert_owner" on public.orders;
create policy "orders_insert_owner"
  on public.orders for insert
  with check (auth.uid() = owner_id);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  name text not null,
  quantity integer not null default 1,
  unit_price_cents integer not null default 0,
  modifiers jsonb not null default '[]'::jsonb
);

create index if not exists order_items_order_idx on public.order_items (order_id);

alter table public.order_items enable row level security;

drop policy if exists "order_items_select_team" on public.order_items;
create policy "order_items_select_team"
  on public.order_items for select
  using (
    exists (
      select 1 from public.orders o
       where o.id = order_id
         and public.has_project_access(o.project_id)
    )
  );

-- Revenue/billing stays owner-only: build_purchases keeps its original policy.

drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

drop trigger if exists team_members_updated_at on public.team_members;
create trigger team_members_updated_at
  before update on public.team_members
  for each row execute function public.set_updated_at();

-- Locations + paid-order fulfillment. Service role writes orders after Stripe confirms.

create table if not exists public.project_locations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  source_id text not null,
  name text not null,
  address text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, source_id)
);

create index if not exists project_locations_project_idx
  on public.project_locations (project_id, sort_order);

alter table public.project_locations enable row level security;

drop policy if exists "locations_select_team" on public.project_locations;
create policy "locations_select_team"
  on public.project_locations for select
  using (public.has_project_access(project_id));

drop policy if exists "locations_write_owner" on public.project_locations;
create policy "locations_write_owner"
  on public.project_locations for all
  using (public.is_project_owner(project_id))
  with check (public.is_project_owner(project_id));

alter table public.orders
  add column if not exists location_id uuid references public.project_locations (id) on delete set null,
  add column if not exists location_name text,
  add column if not exists payment_status text not null default 'pending',
  add column if not exists public_token text,
  add column if not exists stripe_checkout_session text,
  add column if not exists tax_mode text,
  add column if not exists cart_snapshot jsonb not null default '[]'::jsonb;

update public.orders
   set public_token = 'legacy-' || id::text
 where public_token is null;

alter table public.orders
  alter column public_token set not null;

alter table public.orders
  drop constraint if exists orders_payment_status_check;
alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('pending', 'paid', 'failed', 'cancelled', 'expired'));

create unique index if not exists orders_public_token_idx
  on public.orders (public_token);
create unique index if not exists orders_stripe_session_idx
  on public.orders (stripe_checkout_session)
  where stripe_checkout_session is not null;
create index if not exists orders_paid_queue_idx
  on public.orders (project_id, payment_status, placed_at desc);

-- Kitchen staff may advance status; payment fields stay service-role only in app code.
drop policy if exists "orders_update_manager" on public.orders;
create policy "orders_update_manager"
  on public.orders for update
  using (public.project_role(project_id) in ('owner', 'manager', 'staff'));

drop trigger if exists project_locations_updated_at on public.project_locations;
create trigger project_locations_updated_at
  before update on public.project_locations
  for each row execute function public.set_updated_at();

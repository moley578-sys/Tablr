-- Tablr Phase A — core schema + RLS
-- Safe to re-run: every policy is dropped before create.
-- Apply: paste this whole file into the Supabase SQL editor and Run.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  email text,
  plan_tier text not null default 'free'
    check (plan_tier in ('free', 'builder', 'security', 'commerce')),
  onboarding_step text not null default 'account'
    check (onboarding_step in (
      'account', 'github', 'stripe', 'api_keys', 'first_project', 'done'
    )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Owner connections (GitHub / Stripe / deploy — credentials vaulted later)
-- ---------------------------------------------------------------------------
create table if not exists public.owner_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null
    check (provider in ('github', 'stripe', 'vercel', 'netlify', 'cloudflare', 'domain')),
  status text not null default 'pending'
    check (status in ('pending', 'connected', 'error', 'revoked')),
  external_account_id text,
  metadata jsonb not null default '{}'::jsonb,
  secret_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider)
);

alter table public.owner_connections enable row level security;

drop policy if exists "connections_select_own" on public.owner_connections;
create policy "connections_select_own"
  on public.owner_connections for select
  using (auth.uid() = owner_id);

drop policy if exists "connections_insert_own" on public.owner_connections;
create policy "connections_insert_own"
  on public.owner_connections for insert
  with check (auth.uid() = owner_id);

drop policy if exists "connections_update_own" on public.owner_connections;
create policy "connections_update_own"
  on public.owner_connections for update
  using (auth.uid() = owner_id);

drop policy if exists "connections_delete_own" on public.owner_connections;
create policy "connections_delete_own"
  on public.owner_connections for delete
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  source_url text not null,
  restaurant_name text,
  niche text,
  status text not null default 'draft'
    check (status in ('draft', 'generating', 'preview', 'awaiting_payment', 'paid', 'deployed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_owner_idx on public.projects (owner_id);

alter table public.projects enable row level security;

drop policy if exists "projects_select_own" on public.projects;
create policy "projects_select_own"
  on public.projects for select
  using (auth.uid() = owner_id);

drop policy if exists "projects_insert_own" on public.projects;
create policy "projects_insert_own"
  on public.projects for insert
  with check (auth.uid() = owner_id);

drop policy if exists "projects_update_own" on public.projects;
create policy "projects_update_own"
  on public.projects for update
  using (auth.uid() = owner_id);

drop policy if exists "projects_delete_own" on public.projects;
create policy "projects_delete_own"
  on public.projects for delete
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'queued'
    check (status in (
      'queued', 'scraping', 'generating', 'polishing', 'verifying',
      'sous_review', 'awaiting_payment', 'done', 'failed', 'cancelled'
    )),
  stage text,
  error text,
  manifest jsonb not null default '{}'::jsonb,
  provider_flags jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists jobs_project_idx on public.jobs (project_id);
create index if not exists jobs_owner_status_idx on public.jobs (owner_id, status);

alter table public.jobs enable row level security;

drop policy if exists "jobs_select_own" on public.jobs;
create policy "jobs_select_own"
  on public.jobs for select
  using (auth.uid() = owner_id);

drop policy if exists "jobs_insert_own" on public.jobs;
create policy "jobs_insert_own"
  on public.jobs for insert
  with check (auth.uid() = owner_id);

drop policy if exists "jobs_update_own" on public.jobs;
create policy "jobs_update_own"
  on public.jobs for update
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Brand bibles
-- ---------------------------------------------------------------------------
create table if not exists public.brand_bibles (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  bible jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists brand_bibles_job_idx on public.brand_bibles (job_id);

alter table public.brand_bibles enable row level security;

drop policy if exists "brand_bibles_select_own" on public.brand_bibles;
create policy "brand_bibles_select_own"
  on public.brand_bibles for select
  using (auth.uid() = owner_id);

drop policy if exists "brand_bibles_insert_own" on public.brand_bibles;
create policy "brand_bibles_insert_own"
  on public.brand_bibles for insert
  with check (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Artifacts
-- ---------------------------------------------------------------------------
create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null
    check (kind in ('html', 'css', 'js', 'zip', 'preview', 'image', 'other')),
  storage_path text,
  public_url text,
  bytes bigint,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists artifacts_job_idx on public.artifacts (job_id);

alter table public.artifacts enable row level security;

drop policy if exists "artifacts_select_own" on public.artifacts;
create policy "artifacts_select_own"
  on public.artifacts for select
  using (auth.uid() = owner_id);

drop policy if exists "artifacts_insert_own" on public.artifacts;
create policy "artifacts_insert_own"
  on public.artifacts for insert
  with check (auth.uid() = owner_id);

drop policy if exists "artifacts_delete_own" on public.artifacts;
create policy "artifacts_delete_own"
  on public.artifacts for delete
  using (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Initial build purchases (first 5 → platform test Payment Link)
-- ---------------------------------------------------------------------------
create table if not exists public.build_purchases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  amount_cents integer not null,
  currency text not null default 'usd',
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'refunded')),
  stripe_session_id text,
  stripe_payment_link text,
  sale_number integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists build_purchases_owner_idx on public.build_purchases (owner_id);

alter table public.build_purchases enable row level security;

drop policy if exists "build_purchases_select_own" on public.build_purchases;
create policy "build_purchases_select_own"
  on public.build_purchases for select
  using (auth.uid() = owner_id);

drop policy if exists "build_purchases_insert_own" on public.build_purchases;
create policy "build_purchases_insert_own"
  on public.build_purchases for insert
  with check (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists projects_updated_at on public.projects;
create trigger projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

drop trigger if exists jobs_updated_at on public.jobs;
create trigger jobs_updated_at
  before update on public.jobs
  for each row execute function public.set_updated_at();

drop trigger if exists connections_updated_at on public.owner_connections;
create trigger connections_updated_at
  before update on public.owner_connections
  for each row execute function public.set_updated_at();

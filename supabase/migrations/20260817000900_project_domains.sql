-- Domain connection for generated restaurant sites.
-- Customer keeps the domain at their registrar; Tablr verifies DNS and serves the site.

create table if not exists public.project_domains (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  domain text not null,
  www_domain text not null,
  registrar text,
  dns_provider text,
  connection_method text not null default 'manual'
    check (connection_method in ('manual', 'adapter')),
  verification_status text not null default 'not_started'
    check (verification_status in (
      'not_started', 'awaiting_dns', 'verifying', 'verified', 'live', 'error'
    )),
  ssl_status text not null default 'pending'
    check (ssl_status in ('pending', 'provisioning', 'active', 'error')),
  target_status text not null default 'not_started',
  is_current boolean not null default true,
  verification_token text not null,
  last_verification_at timestamptz,
  last_verification_error text,
  verified_at timestamptz,
  live_at timestamptz,
  apex_observed text[] not null default '{}',
  www_observed text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_domains_project_idx
  on public.project_domains (project_id);

create unique index if not exists project_domains_current_domain_idx
  on public.project_domains (domain)
  where is_current;

create unique index if not exists project_domains_current_project_idx
  on public.project_domains (project_id)
  where is_current;

alter table public.project_domains enable row level security;

drop policy if exists "project_domains_select_own" on public.project_domains;
create policy "project_domains_select_own"
  on public.project_domains for select
  using (auth.uid() = owner_id);

drop policy if exists "project_domains_select_admin" on public.project_domains;
create policy "project_domains_select_admin"
  on public.project_domains for select
  using (public.is_platform_admin());

drop policy if exists "project_domains_update_admin" on public.project_domains;
create policy "project_domains_update_admin"
  on public.project_domains for update
  using (public.is_platform_admin());

-- Writes go through the service role so verification tokens stay server-issued.
revoke insert, update, delete on public.project_domains from authenticated;
grant select on public.project_domains to authenticated;

drop trigger if exists project_domains_updated_at on public.project_domains;
create trigger project_domains_updated_at
  before update on public.project_domains
  for each row execute function public.set_updated_at();

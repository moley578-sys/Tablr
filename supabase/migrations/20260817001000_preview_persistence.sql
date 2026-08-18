-- Persistent outreach previews. Active until an admin archives them.
-- Does not expire or auto-delete generated preview files.

alter table public.projects
  add column if not exists preview_status text not null default 'active'
    check (preview_status in ('active', 'archived')),
  add column if not exists preview_archived_at timestamptz,
  add column if not exists preview_archived_by uuid references public.profiles (id),
  add column if not exists preview_generated_at timestamptz,
  add column if not exists preview_regenerated_at timestamptz;

create index if not exists projects_preview_status_idx
  on public.projects (preview_status);

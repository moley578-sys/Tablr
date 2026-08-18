-- Tablr — one-time, role-bearing team invite links.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.team_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  token_hash text not null unique,
  role text not null default 'staff'
    check (role in ('manager', 'staff')),
  status text not null default 'active'
    check (status in ('active', 'used', 'revoked', 'expired')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_by uuid references public.profiles (id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists team_invites_project_idx
  on public.team_invites (project_id, status);

alter table public.team_invites enable row level security;

drop policy if exists "team_invites_select_owner" on public.team_invites;
create policy "team_invites_select_owner"
  on public.team_invites for select
  using (auth.uid() = owner_id);

drop policy if exists "team_invites_insert_owner" on public.team_invites;
create policy "team_invites_insert_owner"
  on public.team_invites for insert
  with check (
    auth.uid() = owner_id
    and public.is_project_owner(project_id)
  );

drop policy if exists "team_invites_update_owner" on public.team_invites;
create policy "team_invites_update_owner"
  on public.team_invites for update
  using (auth.uid() = owner_id);

drop policy if exists "team_invites_delete_owner" on public.team_invites;
create policy "team_invites_delete_owner"
  on public.team_invites for delete
  using (auth.uid() = owner_id);

-- Safe public preview: returns no token hash or private owner information.
create or replace function public.preview_team_invite(p_token text)
returns table (
  project_id uuid,
  restaurant_name text,
  role text,
  status text,
  expires_at timestamptz
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select
    i.project_id,
    coalesce(p.restaurant_name, 'Restaurant') as restaurant_name,
    i.role,
    case
      when i.status = 'active' and i.expires_at <= now() then 'expired'
      else i.status
    end,
    i.expires_at
  from public.team_invites i
  join public.projects p on p.id = i.project_id
  where i.token_hash = encode(digest(p_token, 'sha256'), 'hex')
  limit 1;
$$;

grant execute on function public.preview_team_invite(text) to anon, authenticated;

-- One transaction claims the bearer link and permanently spends it.
create or replace function public.consume_team_invite(p_token text)
returns table (project_id uuid, role text)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_invite public.team_invites%rowtype;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'You must sign in before accepting an invite.';
  end if;

  select *
    into v_invite
    from public.team_invites
   where token_hash = encode(digest(p_token, 'sha256'), 'hex')
   for update;

  if not found then
    raise exception 'This invite link is invalid.';
  end if;

  if v_invite.status <> 'active' then
    raise exception 'This invite link has already been used or revoked.';
  end if;

  if v_invite.expires_at <= now() then
    update public.team_invites
       set status = 'expired', updated_at = now()
     where id = v_invite.id;
    raise exception 'This invite link has expired.';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  insert into public.team_members (
    project_id,
    owner_id,
    invited_email,
    member_id,
    role,
    status
  )
  values (
    v_invite.project_id,
    v_invite.owner_id,
    lower(v_email),
    auth.uid(),
    v_invite.role,
    'active'
  )
  on conflict (project_id, invited_email)
  do update set
    member_id = excluded.member_id,
    role = excluded.role,
    status = 'active',
    updated_at = now();

  update public.team_invites
     set status = 'used',
         used_by = auth.uid(),
         used_at = now(),
         updated_at = now()
   where id = v_invite.id;

  return query select v_invite.project_id, v_invite.role;
end;
$$;

grant execute on function public.consume_team_invite(text) to authenticated;

drop trigger if exists team_invites_updated_at on public.team_invites;
create trigger team_invites_updated_at
  before update on public.team_invites
  for each row execute function public.set_updated_at();

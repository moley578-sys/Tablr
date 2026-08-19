-- consume_team_invite: RETURNS TABLE (project_id, role) created OUT
-- variables that collide with team_invites.project_id / .role, so
-- RETURN QUERY SELECT v_invite.project_id raised:
--   column reference "project_id" is ambiguous
-- Same for manager and staff — both roles use this function.

drop function if exists public.consume_team_invite(text);

create function public.consume_team_invite(p_token text)
returns table (accepted_project_id uuid, accepted_role text)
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

  accepted_project_id := v_invite.project_id;
  accepted_role := v_invite.role;
  return next;
end;
$$;

grant execute on function public.consume_team_invite(text) to authenticated;

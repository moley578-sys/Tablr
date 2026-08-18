-- Keep Stripe/GitHub secret material writable only by the service role.
-- Authenticated clients may still read connection status + metadata, not secret_ref.

create or replace function public.protect_connection_secrets()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user <> 'service_role' then
    if tg_op = 'INSERT' then
      new.secret_ref := null;
    elsif tg_op = 'UPDATE' then
      new.secret_ref := old.secret_ref;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_connection_secrets on public.owner_connections;
create trigger protect_connection_secrets
  before insert or update on public.owner_connections
  for each row execute function public.protect_connection_secrets();

revoke select on public.owner_connections from authenticated;
grant select (
  id,
  owner_id,
  provider,
  status,
  external_account_id,
  metadata,
  created_at,
  updated_at
) on public.owner_connections to authenticated;

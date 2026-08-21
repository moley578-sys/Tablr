-- Isolate platform access to a single administrator account.
-- Operator: yoboidlee2@gmail.com

-- Demote every other platform admin flag.
update public.profiles
   set is_platform_admin = false
 where lower(coalesce(email, '')) is distinct from lower('yoboidlee2@gmail.com');

-- Re-assert the single operator.
update public.profiles
   set is_platform_admin = true
 where lower(email) = lower('yoboidlee2@gmail.com');

-- Kill outstanding team invites so signup-via-invite cannot mint new users.
update public.team_invites
   set status = 'revoked'
 where status = 'active';

-- Suspend non-owner team memberships (restaurant staff accounts).
update public.team_members
   set status = 'suspended'
 where role <> 'owner'
   and status = 'active';

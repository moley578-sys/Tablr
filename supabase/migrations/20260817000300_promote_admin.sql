-- Promote the platform admin account.
-- Replace the email below with the Google address you sign in with.

update public.profiles
   set is_platform_admin = true
 where lower(email) = lower('yoboidlee2@gmail.com');

-- Fallback: if the email above didn't match, promote the earliest account.
update public.profiles
   set is_platform_admin = true
 where id = (
   select id from public.profiles order by created_at asc limit 1
 )
   and not exists (
     select 1 from public.profiles where is_platform_admin
   );

-- Promote only the platform operator. No earliest-account fallback.

update public.profiles
   set is_platform_admin = true
 where lower(email) = lower('yoboidlee2@gmail.com');

-- Re-assert admin for the sole operator account (safe to re-run).

update public.profiles
   set is_platform_admin = true
 where lower(email) = lower('yoboidlee2@gmail.com');

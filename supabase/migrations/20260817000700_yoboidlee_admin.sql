-- Re-assert admin for yoboidlee accounts (safe to re-run).

update public.profiles
   set is_platform_admin = true
 where lower(email) like '%yoboidlee2%';

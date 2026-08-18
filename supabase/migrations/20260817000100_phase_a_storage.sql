-- Tablr Phase A — Storage bucket for generated sites.
--
-- If this errors with "must be owner of table objects", skip it and instead:
--   Dashboard → Storage → New bucket → name: site-artifacts, Public: off
--   Then add the policies below via Storage → Policies UI.
--
-- Paths are namespaced per user: <auth.uid()>/<job_id>/<file>

insert into storage.buckets (id, name, public)
values ('site-artifacts', 'site-artifacts', false)
on conflict (id) do nothing;

drop policy if exists "site_artifacts_select_own" on storage.objects;
create policy "site_artifacts_select_own"
  on storage.objects for select
  using (
    bucket_id = 'site-artifacts'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "site_artifacts_insert_own" on storage.objects;
create policy "site_artifacts_insert_own"
  on storage.objects for insert
  with check (
    bucket_id = 'site-artifacts'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "site_artifacts_update_own" on storage.objects;
create policy "site_artifacts_update_own"
  on storage.objects for update
  using (
    bucket_id = 'site-artifacts'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "site_artifacts_delete_own" on storage.objects;
create policy "site_artifacts_delete_own"
  on storage.objects for delete
  using (
    bucket_id = 'site-artifacts'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

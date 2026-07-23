-- ============================================================
-- Species silhouettes ("Fish Dex")
-- Each species gets artwork for the collection grid: either a bundled
-- catalog silhouette (catalog_key -> an inline SVG shipped in
-- fish-catalog.js) or a custom image the owner uploads (image_path ->
-- an object in the public `species-images` bucket).
--
-- NOTE: like `games` and `game_members`, `species` uses COLUMN-LEVEL
-- grants. Adding the columns is not enough on its own — without the
-- grants in step 2 the owner gets "permission denied for table species"
-- when reading/writing the new columns. Steps 1-4 are all required.
--
-- The custom-upload path (step 4) has two non-obvious gotchas that each
-- surface as the same opaque "new row violates row-level security policy"
-- error: (a) a bare `name` inside the ownership EXISTS collides with
-- games.name, and (b) the `upsert: true` upload needs a SELECT policy on
-- the bucket. Both are handled below — read the step-4 comments before
-- editing.
-- ============================================================

-- 1) The columns --------------------------------------------------------
alter table public.species
  add column if not exists catalog_key text;
alter table public.species
  add column if not exists image_path text;

-- 2) Column grants ------------------------------------------------------
-- species is column-level (not table-level): without these the app gets
-- "permission denied for table species" on select/insert/update of the
-- new columns. Existing row-level RLS still decides WHO can write.
grant select (catalog_key, image_path),
      insert (catalog_key, image_path),
      update (catalog_key, image_path)
  on public.species to authenticated;

-- 3) Storage bucket -----------------------------------------------------
-- Custom species art lives in the `species-images` bucket, keyed per
-- game at `<game_id>/<species_id>`. The bucket must be PUBLIC — the app
-- builds the link with getPublicUrl, which only resolves on a public
-- bucket (otherwise the save succeeds but the image 403s and never
-- renders, same as game-backgrounds).
--
-- Prefer creating this bucket in the Dashboard (Storage -> New bucket,
-- Public ON). A raw `insert into storage.buckets` also works, but if the
-- bucket ever misbehaves, deleting + recreating it via the Dashboard is
-- the clean reset.
insert into storage.buckets (id, name, public)
  values ('species-images', 'species-images', true)
  on conflict (id) do update set public = true;

-- 4) Policies -----------------------------------------------------------
-- Only the OWNER of the game may write objects under `<game_id>/...`.
-- is_game_owner(game_id, user) is SECURITY DEFINER, so the check bypasses
-- games' own RLS from inside the storage policy (a bare EXISTS against
-- games can silently return nothing in that nested context). It already
-- exists in this project (used by species/catches policies).
--
-- storage.foldername(objects.name)[1] is the "<game_id>" folder segment.
-- Use `objects.name`, NOT bare `name` — `games` also has a `name` column
-- (the game's title), so an unqualified `name` in a subquery resolves to
-- games.name instead of the storage path.
--
-- The SELECT policy below is REQUIRED even though the bucket is public and
-- reads go through getPublicUrl. The app uploads with `upsert: true`, and
-- an upsert makes Storage run an internal existence-check SELECT on
-- storage.objects first. With no SELECT policy for this bucket, that check
-- is denied and the whole upload fails with a generic
-- "new row violates row-level security policy" — even with a valid,
-- authenticated session and a correct insert policy. This was the single
-- hardest part of getting custom uploads working.
drop policy if exists "owner species-image select" on storage.objects;
create policy "owner species-image select" on storage.objects
  for select to authenticated using (bucket_id = 'species-images');

drop policy if exists "owner species-image insert" on storage.objects;
create policy "owner species-image insert" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'species-images'
    and public.is_game_owner(((storage.foldername(objects.name))[1])::uuid, auth.uid())
  );

drop policy if exists "owner species-image update" on storage.objects;
create policy "owner species-image update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'species-images'
    and public.is_game_owner(((storage.foldername(objects.name))[1])::uuid, auth.uid())
  )
  with check (
    bucket_id = 'species-images'
    and public.is_game_owner(((storage.foldername(objects.name))[1])::uuid, auth.uid())
  );

drop policy if exists "owner species-image delete" on storage.objects;
create policy "owner species-image delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'species-images'
    and public.is_game_owner(((storage.foldername(objects.name))[1])::uuid, auth.uid())
  );

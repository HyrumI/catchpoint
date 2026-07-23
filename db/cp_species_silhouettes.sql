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
insert into storage.buckets (id, name, public)
  values ('species-images', 'species-images', true)
  on conflict (id) do update set public = true;

-- 4) Write policies -----------------------------------------------------
-- Only the OWNER of the game may write objects under `<game_id>/...`.
-- storage.foldername(objects.name)[1] is the "<game_id>" folder segment.
-- NOTE: must be `objects.name`, not bare `name` — `games` also has a `name`
-- column (the game's title), so an unqualified `name` inside the EXISTS
-- resolves to games.name instead of the storage path, and the folder split
-- of a title string is never a game id, so the check always fails.
-- (Reads need no policy on a public bucket.)
drop policy if exists "owner species-image insert" on storage.objects;
create policy "owner species-image insert" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'species-images'
    and exists (
      select 1 from public.games g
      where g.id::text = (storage.foldername(objects.name))[1]
        and g.owner_id = auth.uid()
    )
  );

drop policy if exists "owner species-image update" on storage.objects;
create policy "owner species-image update" on storage.objects
  for update to authenticated using (
    bucket_id = 'species-images'
    and exists (
      select 1 from public.games g
      where g.id::text = (storage.foldername(objects.name))[1]
        and g.owner_id = auth.uid()
    )
  );

drop policy if exists "owner species-image delete" on storage.objects;
create policy "owner species-image delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'species-images'
    and exists (
      select 1 from public.games g
      where g.id::text = (storage.foldername(objects.name))[1]
        and g.owner_id = auth.uid()
    )
  );

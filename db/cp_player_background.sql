-- ============================================================
-- Per-player game background
-- Each member sets their own background photo for a game (in player
-- settings) instead of the owner setting one game-wide. The old
-- games.background_url is no longer written or read by the app; it is
-- left in place (non-destructive) and can be dropped later if desired.
--
-- NOTE (corrected after rollout): getting this to actually save + render
-- took FOUR things, not just the column. `game_members` turned out to use
-- column-level grants, and its UPDATE RLS only allowed the owner to edit
-- member rows — so a player's self-update silently affected 0 rows (no
-- error, app wrongly reported "saved"). Steps 1-4 below are all required.
-- ============================================================

-- 1) The column ---------------------------------------------------------
alter table public.game_members
  add column if not exists background_url text;

-- 2) Column grants ------------------------------------------------------
-- game_members is column-level (not table-level): without these, the app
-- gets "permission denied for table game_members" on select/update.
grant select (background_url), update (background_url)
  on public.game_members to authenticated;

-- 3) Self-update RLS ----------------------------------------------------
-- Let a member update their OWN row. Additive (RLS policies are OR'd), so
-- the owner's existing access is unaffected. Without this the player's
-- update matches 0 rows and silently no-ops (same gotcha bit the in-game
-- display_name save). Rename to match your policy convention if desired.
drop policy if exists "member updates own game_members row" on public.game_members;
create policy "member updates own game_members row" on public.game_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 4) Storage ------------------------------------------------------------
-- Backgrounds live in the `game-backgrounds` bucket, keyed per member at
-- `<game_id>/<user_id>.jpg` (was `<game_id>.jpg` when owner-set).
--
-- The bucket must be PUBLIC — the app builds the image link with
-- getPublicUrl, which only resolves on a public bucket. Otherwise the save
-- succeeds but the image 403s and never renders.
update storage.buckets set public = true where id = 'game-backgrounds';

-- Write policies: a member may write ONLY their own <gid>/<uid>.jpg for a
-- game they belong to. storage.filename(name) is "<uid>.jpg", so it must
-- equal auth.uid()||'.jpg'. (Reads need no policy on a public bucket.)
drop policy if exists "member bg insert" on storage.objects;
create policy "member bg insert" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'game-backgrounds'
    and storage.filename(name) = auth.uid()::text || '.jpg'
    and exists (
      select 1 from public.game_members m
      where m.user_id = auth.uid()
        and m.game_id::text = (storage.foldername(name))[1]
    )
  );

drop policy if exists "member bg update" on storage.objects;
create policy "member bg update" on storage.objects
  for update to authenticated using (
    bucket_id = 'game-backgrounds'
    and storage.filename(name) = auth.uid()::text || '.jpg'
  );

drop policy if exists "member bg delete" on storage.objects;
create policy "member bg delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'game-backgrounds'
    and storage.filename(name) = auth.uid()::text || '.jpg'
  );

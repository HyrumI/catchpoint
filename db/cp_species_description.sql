-- ============================================================
-- Species description (Fish Dex popup — CP-34)
-- A per-game, owner-editable blurb shown in the species detail popup's
-- "Info" section. Catalog fish also have a default blurb shipped in
-- fish-catalog.js (FISH_DESCRIPTIONS); a non-empty species.description
-- overrides that default for this game.
--
-- NOTE: like the rest of `species`, this is a COLUMN-LEVEL grant table —
-- adding the column is not enough. Without the grant below the owner gets
-- "permission denied for table species" when reading/writing description.
-- Row-level RLS still decides WHO can write (the game owner). Both steps
-- are required.
-- ============================================================

-- 1) The column ---------------------------------------------------------
alter table public.species
  add column if not exists description text;

-- 2) Column grant -------------------------------------------------------
grant select (description),
      insert (description),
      update (description)
  on public.species to authenticated;

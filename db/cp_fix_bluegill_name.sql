-- ============================================================
-- Fix "Blue Gill" -> "Bluegill" (correct spelling) on existing species.
--
-- Run in Supabase → SQL Editor. Idempotent (safe to re-run). The fish catalog
-- display name is fixed in fish-catalog.js; this renames species rows that were
-- already created with the old spelling. Matches any spacing/casing variant
-- ("Blue Gill", "blue gill", "BlueGill") but NOT longer names like
-- "Blue Gill Sunfish".
-- ============================================================

update public.species
set name = 'Bluegill'
where lower(regexp_replace(name, '\s+', '', 'g')) = 'bluegill'
  and name <> 'Bluegill';

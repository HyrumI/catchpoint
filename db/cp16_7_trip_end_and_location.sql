-- ============================================================
-- CP-16.7  Retroactive cleanup for existing ended trips
--
-- Run in Supabase → SQL Editor. Idempotent (safe to re-run). No schema changes,
-- so no new grants are needed. Going forward the app does both of these at
-- "End trip" time (see endTrip in game.js); this backfills history.
--
--   (1) ended_at = the trip's LAST catch time. Photos/details are often filled
--       in well after fishing stops, which inflated trip duration and hurt the
--       catch-rate stat. Skunked trips (no catches) are left untouched.
--   (2) each catch's location = its trip's location, where the catch has no
--       location of its own — so trip-location data is actually usable per catch.
-- ============================================================

-- (1) Pull each ended trip's end time back to its latest catch.
update public.trips t
set ended_at = sub.max_caught
from (
  select trip_id, max(caught_at) as max_caught
  from public.catches
  where trip_id is not null
  group by trip_id
) sub
where t.id = sub.trip_id
  and t.status = 'ended'
  and sub.max_caught is not null
  and (t.ended_at is null or t.ended_at <> sub.max_caught);

-- (2) Backfill catch location from the trip's location where the catch has none.
update public.catches c
set location = t.location
from public.trips t
where c.trip_id = t.id
  and t.location is not null
  and t.location <> ''
  and (c.location is null or c.location = '');

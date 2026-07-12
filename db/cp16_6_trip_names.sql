-- ============================================================
-- CP-16.6  Trip names — optional name on a trip.
-- trips uses table-level grants + owner RLS from CP-16.1, so a new
-- nullable column needs no extra grants or policies. Trip queries use
-- select('*'), so the name flows through automatically.
-- ============================================================
alter table public.trips add column if not exists name text;

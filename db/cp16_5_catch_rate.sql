-- ============================================================
-- CP-16.5  Catch-rate display option
-- Run in Supabase → SQL Editor BEFORE deploying the CP-16.5 code
-- (loadGame selects show_catch_rate; the column must exist first).
-- min_trip_minutes already exists from CP-16.1.
-- ============================================================
alter table public.games
  add column if not exists show_catch_rate boolean not null default false;

-- games uses column-level grants — grant the new column explicitly.
grant select (show_catch_rate) on public.games to authenticated;
grant update (show_catch_rate) on public.games to authenticated;

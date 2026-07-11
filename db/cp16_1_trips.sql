-- ============================================================
-- CP-16.1  Trips: data model, RLS, grants  (approach B — staging table)
--
-- Run in Supabase → SQL Editor. Idempotent (safe to re-run).
--
-- Design: quick-added catches during a trip live in `trip_entries` (drafts,
-- owner-only). On "End trip" the app validates each entry against the game's
-- required fields and inserts a real `catches` row per entry (carrying its
-- captured caught_at + trip_id). So `catches`, scoring, feed, and the CP-51
-- notifications are untouched; the "new catch" pings fire on finalize.
--
-- ASSUMPTIONS to verify against the live schema (don't affect behavior):
--   * user_id references public.profiles(id); profiles.id = auth.users.id, so
--     auth.uid() matches either. If your other tables reference auth.users(id),
--     that's equally fine — same UUID.
--   * `catches` grants: the games table uses column-level grants (a new column
--     needs an explicit GRANT or reads 403). The catches column grant below is
--     harmless if catches uses table-level grants instead.
-- ============================================================

-- 1) games: owner-set minimum trip length (minutes) for the catch-rate stat.
--    Trips shorter than this are excluded from the ratio (anti-banking).
alter table public.games
  add column if not exists min_trip_minutes integer not null default 0;
-- games uses column-level grants — grant the new column explicitly.
grant select (min_trip_minutes) on public.games to authenticated;
grant update (min_trip_minutes) on public.games to authenticated;

-- 2) trips
create table if not exists public.trips (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.games(id)    on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'active' check (status in ('active','ended')),
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  location    text,
  notes       text,
  created_at  timestamptz not null default now()
);
-- at most one ACTIVE trip per user per game
create unique index if not exists trips_one_active_per_user_game
  on public.trips (game_id, user_id) where status = 'active';
create index if not exists trips_game_user_idx on public.trips (game_id, user_id);

-- 3) trip_entries — draft catches captured via quick-add (owner-only)
create table if not exists public.trip_entries (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  caught_at   timestamptz not null default now(),   -- stamped at quick-add
  species_id  uuid references public.species(id) on delete set null,
  weight      numeric,
  length      numeric,
  bait        text,
  location    text,
  photo_url   text,                                 -- staged photo path
  created_at  timestamptz not null default now()
);
create index if not exists trip_entries_trip_idx on public.trip_entries (trip_id);

-- 4) catches: link finalized catches back to their trip (powers trip views + rate stat)
alter table public.catches
  add column if not exists trip_id uuid references public.trips(id) on delete set null;
create index if not exists catches_trip_idx on public.catches (trip_id);
-- harmless if catches uses table-level grants; required if column-level like games.
grant select (trip_id) on public.catches to authenticated;
grant update (trip_id) on public.catches to authenticated;

-- 5) Row-Level Security
alter table public.trips        enable row level security;
alter table public.trip_entries enable row level security;

-- trips: any member of the game can read (parity with catches, for trip views +
-- the leaderboard catch-rate stat); only the trip owner can write.
drop policy if exists trips_select_members on public.trips;
create policy trips_select_members on public.trips for select
  using (exists (select 1 from public.game_members m
                 where m.game_id = trips.game_id and m.user_id = auth.uid()));

drop policy if exists trips_insert_own on public.trips;
create policy trips_insert_own on public.trips for insert
  with check (user_id = auth.uid()
              and exists (select 1 from public.game_members m
                          where m.game_id = trips.game_id and m.user_id = auth.uid()));

drop policy if exists trips_update_own on public.trips;
create policy trips_update_own on public.trips for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists trips_delete_own on public.trips;
create policy trips_delete_own on public.trips for delete
  using (user_id = auth.uid());

-- trip_entries: strictly private to the trip owner (in-progress drafts).
drop policy if exists trip_entries_all_own on public.trip_entries;
create policy trip_entries_all_own on public.trip_entries for all
  using      (exists (select 1 from public.trips t
                      where t.id = trip_entries.trip_id and t.user_id = auth.uid()))
  with check (exists (select 1 from public.trips t
                      where t.id = trip_entries.trip_id and t.user_id = auth.uid()));

-- 6) Grants for new tables. service_role included so the push Worker never 403s
--    if it later needs to read trips (see notifications-cp51 grant gotcha).
grant select, insert, update, delete on public.trips        to authenticated;
grant select, insert, update, delete on public.trip_entries to authenticated;
grant all on public.trips        to service_role;
grant all on public.trip_entries to service_role;

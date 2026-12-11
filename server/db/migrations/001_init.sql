-- CatchPoint schema. Table and column names follow the original Supabase
-- schema so existing data can be imported. What Supabase did for us is now
-- done here: users/sessions replace Supabase Auth, and `images` replaces
-- Supabase Storage (photos live in the database as bytea).

-- ---------- Accounts ----------
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,              -- bcrypt
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,               -- sha256 of the cookie value
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- Every uploaded picture: avatars, catch photos, species art, backgrounds.
CREATE TABLE images (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data         BYTEA NOT NULL,
  content_type TEXT NOT NULL,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  id              UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username        TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 40),
  display_name    TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  avatar_image_id UUID REFERENCES images(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX profiles_username_key ON profiles (lower(username));

-- ---------- Games ----------
CREATE TABLE games (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  owner_id                UUID NOT NULL REFERENCES profiles(id),
  password_hash           TEXT,                        -- bcrypt; null = no password
  join_code               TEXT,
  code_visible_to_members BOOLEAN NOT NULL DEFAULT false,
  status                  TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  first_catch_enabled     BOOLEAN NOT NULL DEFAULT true,
  first_catch_bonus       INTEGER NOT NULL DEFAULT 0,
  record_enabled          BOOLEAN NOT NULL DEFAULT true,
  record_bonus            INTEGER NOT NULL DEFAULT 0,
  record_margin           NUMERIC NOT NULL DEFAULT 0,
  big_fish_enabled        BOOLEAN NOT NULL DEFAULT false,
  big_fish_bonus          INTEGER NOT NULL DEFAULT 0,
  big_fish_threshold      NUMERIC,
  weight_required         BOOLEAN NOT NULL DEFAULT true,
  weight_unit             TEXT NOT NULL DEFAULT 'lb' CHECK (weight_unit IN ('lb', 'kg')),
  length_required         BOOLEAN NOT NULL DEFAULT false,
  length_unit             TEXT NOT NULL DEFAULT 'in' CHECK (length_unit IN ('in', 'cm')),
  show_species_count      BOOLEAN NOT NULL DEFAULT true,
  show_total_catches      BOOLEAN NOT NULL DEFAULT true,
  show_biggest_fish       BOOLEAN NOT NULL DEFAULT true,
  show_catch_rate         BOOLEAN NOT NULL DEFAULT false,
  min_trip_minutes        INTEGER NOT NULL DEFAULT 0 CHECK (min_trip_minutes >= 0),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX games_name_key ON games (lower(name));

-- Players and read-only viewers of a game (many-to-many profiles <-> games)
CREATE TABLE game_members (
  game_id             UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role                TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'viewer')),
  display_name        TEXT,                    -- per-game name override
  background_image_id UUID REFERENCES images(id) ON DELETE SET NULL,
  joined_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id)
);
CREATE INDEX game_members_user_idx ON game_members (user_id);

-- Species: owner-added (active) or player-suggested (pending until priced)
CREATE TABLE species (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id            UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  points             INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected', 'retired')),
  suggested_by       UUID REFERENCES profiles(id) ON DELETE SET NULL,
  big_fish_threshold NUMERIC,
  catalog_key        TEXT,                     -- bundled artwork
  image_id           UUID REFERENCES images(id) ON DELETE SET NULL, -- custom artwork
  description        TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX species_game_name_key ON species (game_id, lower(name));

-- ---------- Trips ----------
CREATE TABLE trips (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id    UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  name       TEXT,
  location   TEXT,
  notes      TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX trips_one_active_per_user_game ON trips (game_id, user_id) WHERE status = 'active';
CREATE INDEX trips_game_user_idx ON trips (game_id, user_id);

-- Draft catches quick-added during an active trip (private to the trip owner)
CREATE TABLE trip_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id        UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  caught_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  species_id     UUID REFERENCES species(id) ON DELETE SET NULL,
  weight         NUMERIC,
  length         NUMERIC,
  bait           TEXT,
  location       TEXT,
  photo_image_id UUID REFERENCES images(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trip_entries_trip_idx ON trip_entries (trip_id);

-- ---------- Catches ----------
-- Deleting a species leaves its catches with no species ("reassign pool").
CREATE TABLE catches (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  species_id  UUID REFERENCES species(id) ON DELETE SET NULL,
  weight      NUMERIC CHECK (weight >= 0),
  length      NUMERIC CHECK (length >= 0),
  bait        TEXT,
  location    TEXT,
  caught_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  time_manual BOOLEAN NOT NULL DEFAULT false,   -- hand-entered time: no bonuses
  status      TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'challenged', 'rejected')),
  is_favorite BOOLEAN NOT NULL DEFAULT false,
  trip_id     UUID REFERENCES trips(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX catches_game_time_idx ON catches (game_id, caught_at DESC);
CREATE INDEX catches_user_idx ON catches (game_id, user_id);
CREATE INDEX catches_species_idx ON catches (species_id);
CREATE INDEX catches_trip_idx ON catches (trip_id);

CREATE TABLE catch_photos (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catch_id    UUID NOT NULL REFERENCES catches(id) ON DELETE CASCADE,
  image_id    UUID NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX catch_photos_catch_idx ON catch_photos (catch_id);

-- ---------- Challenges ----------
CREATE TABLE challenges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catch_id    UUID NOT NULL UNIQUE REFERENCES catches(id) ON DELETE CASCADE, -- once per catch
  opened_by   UUID REFERENCES profiles(id) ON DELETE SET NULL,
  opened_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  result      TEXT CHECK (result IN ('keep', 'remove')),
  resolved_by TEXT CHECK (resolved_by IN ('vote', 'owner')),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE challenge_votes (
  challenge_id UUID NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  vote         TEXT NOT NULL CHECK (vote IN ('keep', 'remove')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (challenge_id, user_id)
);

-- ---------- Owner review queues ----------
-- A player asks the owner to put a value on a 0-point species.
CREATE TABLE species_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  species_id   UUID NOT NULL REFERENCES species(id) ON DELETE CASCADE,
  game_id      UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at  TIMESTAMPTZ,
  UNIQUE (species_id, requested_by)
);

-- A player appeals a rejected species once; it goes back to pending.
CREATE TABLE species_appeals (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  species_id  UUID NOT NULL REFERENCES species(id) ON DELETE CASCADE,
  game_id     UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  appealed_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (species_id, appealed_by)
);

-- ---------- Notifications ----------
CREATE TABLE notification_prefs (
  user_id        UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  challenged     BOOLEAN NOT NULL DEFAULT true,
  vote_needed    BOOLEAN NOT NULL DEFAULT true,
  records        BOOLEAN NOT NULL DEFAULT true,
  new_catch      BOOLEAN NOT NULL DEFAULT true,
  owner_review   BOOLEAN NOT NULL DEFAULT true,
  my_submissions BOOLEAN NOT NULL DEFAULT true,
  lead_loss      BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

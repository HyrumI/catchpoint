# CatchPoint

CatchPoint turns a fishing trip or tournament into a friendly competition. An organizer sets up a game and decides which species count and what each one is worth. Players log catches with a photo, and a live leaderboard keeps score, with bonuses for first catches, records and big fish. Anyone can challenge a suspicious catch, and the group votes on it.

This is CatchPoint rebuilt for the CS 2610 final project: the same app, features and look as before, but it now runs on my own home server. The old version kept its data in Supabase and sent notifications through a Cloudflare Worker. This version has its own **Express JSON API** and **PostgreSQL** database, and the front end is a **React single-page app** with client-side routing. See [PROPOSAL.md](PROPOSAL.md) for the proposal.

- **Live site:** https://catch-point.com
- **Code:** https://github.com/HyrumI/catchpoint/tree/react-express-postgres

## Try it

`npm run seed` adds a sample game, **Strawberry Reservoir Showdown**, with four players, catches, a finished trip, a pending species suggestion, a valuation request and an open challenge.

| Email | Password | Notes |
|---|---|---|
| `demo@example.com` | `catchpoint` | Owner of the sample game, with items waiting in its review queue |
| `sam@example.com`, `jordan@example.com`, `riley@example.com` | `catchpoint` | Other players |

To try joining, sign up as a new user, open **Find / Join games**, choose **Join as viewer** and enter join code **DEMO42**.

## Features

- Accounts: sign up with a profile picture, log in, log out, edit your profile and password
- Games: create one (optionally with a password), find and join as a player or a view-only viewer, leave a game
- Catches: photo, species, weight and length (in the game's units, or converted), bait, location and catch time. You can edit a catch, add photos, mark favorites and delete it.
- Suggest a new species while logging a catch. The owner prices and approves it, or rejects it, and you can appeal once.
- Ask the owner to revalue a species
- Trips: start a trip, quick-add catches as they happen with the time stamped, fill in the details later, then end the trip to submit them all. Trip history and a catch-rate stat.
- Game page: a stats bar, the owner's review queue, the leaderboard, a photo carousel, the species collection with stats for each species, and a catch feed with challenges pinned at the top
- Catch feed: filter by species and angler, sort by newest, oldest, most points or heaviest, five catches per page
- Player pages: score, species collection, trips, a catch calendar and search
- Challenges: open one, vote keep or remove, or the owner decides
- Game management (owner): status (active, paused or ended), bonuses, required fields and units, which stats to show, the join code, players (remove, or reassign catches) and deleting the game
- Per-game settings: an in-game display name and your own background photo
- Push notifications (optional), and the app can be installed on a phone (PWA)

## Changes from the proposal

[PROPOSAL.md](PROPOSAL.md) is unchanged. Here is how the finished project differs from it.

**Built as proposed:** every core feature: accounts and profiles, creating and joining games, owner-managed species and points, catches with photos, the leaderboard with first-catch and record bonuses, the catch feed with filters and pagination, and challenges with voting.

**Stretch goals:**
- **View-only spectators: done.** Members can join as a viewer, who can see everything but can't log catches, challenge or vote.
- **Live updates over WebSockets: not done.** The game page has a Refresh button, and push notifications tell players about new catches, records and challenges.
- **Season stats and charts: not done.** The species popup and player pages show stats (top angler, best month, best time of day, top bait, catch rate) as text rather than charts.

**Added beyond the proposal:** fishing trips, species suggestions with owner approval and appeals, revalue requests, a big-fish bonus, game passwords and statuses, catch reassignment, per-game display names and backgrounds, push notifications, and an installable app. These all come from my earlier version of CatchPoint, which I ported in full.

**Design changes:**
- **More tables (17 instead of 8)** to support those features. The eight proposed tables are all here, except that `votes` is named `challenge_votes`.
- **Some endpoints were renamed or combined.** `GET /api/games/:id/leaderboard` became `GET /api/games/:id/board`, which returns the leaderboard together with the catches and species, so the game page loads with one request. Votes are `POST /api/challenges/:id/vote`.
- **Scoring is calculated in JavaScript on the server** (`server/lib/scoring.js`) from the catches the database returns, instead of in a single SQL query. Every request still recalculates it, so editing, deleting or rejecting a catch changes the scores right away.
- **Photos are stored in PostgreSQL**, which settles the risk the proposal raised about where uploads would live. They're resized in the browser before upload and served only to members of the game.
- **Hosting:** the site runs on my own home server in Docker, reached through a Cloudflare Tunnel, instead of a hosting service.

## Scoring rules

All scoring is done on the server in `server/lib/scoring.js` and recalculated from the database on every request, so every page shows the same numbers.

- Each approved catch earns its species' points.
- **First catch** (+bonus): the earliest catch of each species.
- **Record** (+bonus): the first weighed catch of a species sets the record. A later catch that beats it by at least the record margin earns the bonus and becomes the new record. Earlier record catches keep their bonus.
- **Big fish** (+bonus, if turned on): a catch at or above the species' big-fish weight, or the game's default.
- A catch with a time entered by hand earns its base points but **no bonuses**.
- Catches that were rejected, or whose species is still pending, score 0.

**Challenges:** any member except the angler can challenge a catch. Remove wins once more than half the voters vote remove, and keep wins once more than half vote keep. If everyone has voted and it's a tie, the catch stays. The owner can decide early.

## Stack

| Layer | Tech |
|---|---|
| Client | React 19 single-page app, React Router (client-side routing), Vite |
| Server | Express 5 JSON API |
| Database | PostgreSQL via `pg`, plain SQL migrations |
| Auth | bcrypt password hashes, random session tokens stored hashed in `sessions`, httpOnly cookie |
| Images | Resized in the browser, stored as `bytea` in the `images` table, and served by the API (catch photos to members only) |
| Push | `web-push` with VAPID keys, sent directly from the API routes |

In production, Express serves the built React files and sends `index.html` for any path outside `/api`. It never renders pages itself.

### React views
| Route | View |
|---|---|
| `/login`, `/signup` | Log in, sign up |
| `/home` | Your games |
| `/create`, `/join` | Create a game, find and join games |
| `/profile` | Edit your profile and notification settings |
| `/game/:gid` | Game page (a catch popup opens with `?catch=`) |
| `/game/:gid/submit`, `/game/:gid/catch/:cid/edit` | Log a catch, edit a catch |
| `/game/:gid/player/:uid` | Player page |
| `/game/:gid/trip`, `/game/:gid/trips/:tid` | Your active trip, a past trip |
| `/game/:gid/manage` | Game management (owner) |
| `/game/:gid/my-settings` | Your settings for this game |

### API endpoints (all under `/api`)
| Area | Endpoints |
|---|---|
| Auth | `POST /auth/signup` · `/auth/login` · `/auth/logout`, `GET`/`PATCH /auth/me`, `GET`/`PATCH /auth/notifications`, `POST`/`DELETE /auth/push-subscriptions` |
| Games | `GET /games`, `GET /games/browse?q=`, `POST /games`, `POST /games/:id/join` · `/view`, `DELETE /games/:id/membership`, `GET`/`PATCH`/`DELETE /games/:id` |
| Board | `GET /games/:id/board` (catches with point breakdowns, species, leaderboard) |
| Catches | `GET /games/:id/catches/suggestions`, `POST /games/:id/catches`, `GET`/`PATCH`/`DELETE /catches/:cid`, `POST /catches/:cid/photos` · `/favorite` · `/reassign` |
| Challenges | `POST /catches/:cid/challenge`, `POST /challenges/:id/vote` · `/decide` |
| Species | `POST /games/:id/species`, `PATCH`/`DELETE /species/:sid`, `POST /species/:sid/decision` · `/valuation` · `/appeal`, `GET /games/:id/my-requests` · `/review`, `POST /species-requests/:rid` |
| Members | `GET /games/:id/members`, `PATCH /games/:id/members/me`, `DELETE /games/:id/members/:uid` |
| Trips | `GET /games/:id/trips/active`, `GET`/`POST /games/:id/trips`, `GET`/`PATCH`/`DELETE /trips/:tid`, `POST /trips/:tid/entries` · `/end`, `PATCH`/`DELETE /trip-entries/:eid` |
| Images | `GET /images/:id` |

Errors always come back as `{ "error": "message" }` with a matching status code. Every game route checks membership, and a non-member gets a 404.

### Database tables
`server/db/migrations/001_init.sql`

- `users`, `sessions`, `profiles`, `images`
- `games`, `game_members` (role player or viewer, plus each member's in-game name and background)
- `species` (active, pending, rejected or retired), `species_requests` (revalue requests), `species_appeals`
- `catches`, `catch_photos`
- `trips` (at most one active trip per player per game), `trip_entries`
- `challenges` (at most one per catch), `challenge_votes`
- `notification_prefs`, `push_subscriptions`

## Run it on a home server with Docker (how the live site runs)

`docker-compose.yml` runs the app plus its own PostgreSQL container. On the server:

1. Put the project in a folder (for example `~/catchpoint`) and create a `.env` there containing `POSTGRES_PASSWORD=<a long random password>`. To turn on push notifications, also add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (generate them with `npm run vapid`).
2. Run `docker compose up -d --build`. Migrations run automatically on every start.
3. Load the demo data once with `docker exec catchpoint node server/db/seed.js`.
4. The app listens on `127.0.0.1:8130`. A Cloudflare Tunnel public hostname pointing to `http://localhost:8130` puts it on the internet over https.

To update the site, copy the new code over and run `docker compose up -d --build` again. The data lives in the `catchpoint-data` Docker volume.

## Run it on a home server without Docker

You need Node 22.9 or later and PostgreSQL 14 or later on the server.

1. Create a database user and the databases (in `psql` as the postgres superuser):
   ```sql
   CREATE USER catchpoint WITH PASSWORD 'pick-a-password';
   CREATE DATABASE catchpoint OWNER catchpoint;
   CREATE DATABASE catchpoint_test OWNER catchpoint;
   ```
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL` (and `TEST_DATABASE_URL` if you'll run the tests).
3. For push notifications, run `npm run vapid` and paste both keys into `.env`. Without them the app works the same, just without push.
4. Install, set up the database and build:
   ```powershell
   npm install
   ```
   ```powershell
   npm run migrate
   ```
   ```powershell
   npm run seed
   ```
   ```powershell
   npm run build
   ```
5. Start it with `npm start`. The whole app is then at `http://<server>:3001`. To keep it running after a reboot, run `npm start` under a service manager (pm2, systemd, or NSSM on Windows).

**Reaching it from outside your home network:** the simplest option is a Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:3001`, or a named tunnel on your own domain). It gives you https without opening ports on your router. When the site is served over https, set `COOKIE_SECURE=true`. Push notifications and installing the app on a phone both need https.

## Run it for development

With the same `.env`:

```powershell
npm run server-dev
```
```powershell
npm run client-dev
```

Open http://localhost:5173. Vite forwards `/api` requests to Express on port 3001.

`npm test` runs 17 tests against `TEST_DATABASE_URL`: the scoring rules, plus API tests for auth, permissions, catches, species, trips and challenges. **The tests wipe that database.**

## AI use

I used Claude Code to port my existing CatchPoint app from Supabase to React, Express and PostgreSQL: the migrations, API routes, React views and tests, based on my old code, design and game rules. I checked the work by running the test suite and testing the views in a browser with several accounts.

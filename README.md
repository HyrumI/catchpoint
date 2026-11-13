<p align="center">
  <img src="icon-192.png" width="96" alt="CatchPoint icon">
</p>

<h1 align="center">CatchPoint</h1>

<p align="center">
  <b>Fishing tournaments with a live, fair leaderboard.</b><br>
  A multiplayer progressive web app (PWA) for friendly fishing competitions: log catches with photos, score them automatically, dispute them by vote, and get a push notification when someone beats your record.
</p>

<p align="center">
  <!-- TODO: replace with your live URL -->
  <a href="#">Live app</a> ·
  <a href="#features">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#engineering-highlights">Engineering highlights</a> ·
  <a href="#running-locally">Run it</a>
</p>

<p align="center">
  <img alt="Vanilla JS" src="https://img.shields.io/badge/JavaScript-vanilla-f3cf6d?logo=javascript&logoColor=black">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3ECF8E?logo=supabase&logoColor=white">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white">
  <img alt="Deploy" src="https://github.com/HyrumI/catchpoint/actions/workflows/deploy.yml/badge.svg">
</p>

---

## What it is

An owner creates a game and picks the species that count and what each one is worth. Players join with a code and submit catches (photo, species, weight, length, bait, location). The app keeps a live leaderboard with bonus rules, and the group can challenge any catch that looks wrong.

I designed, built, and shipped it on my own, using a ticket → branch → pull request → auto-deploy workflow: **80 merged PRs across 40+ tickets in about four weeks.**

## Features

| | |
|---|---|
| 🏆 **Live scoring** | Base points per species, plus **first-catch**, **record** (with a configurable margin), and **big-fish** bonuses. Owners can switch each bonus on or off and change its value. |
| ⚖️ **Challenges & voting** | Any player can dispute a catch. Members vote, and a challenged catch stops counting until the vote resolves it. |
| 📸 **Photo catch log** | Photos are compressed in the browser before upload and stored privately, served through 1-hour signed URLs. |
| 🎣 **Trips** | Start a fishing session and quick-add catches. Players earn a catches-per-hour stat over trips that meet a minimum length. |
| 🐟 **Species collection** | A "Fish Dex" grid with a 40-species artwork catalog. Uncaught fish stay greyed out, and tapping a species shows its records, best month, and best hour. |
| 🔔 **Push notifications** | New catch, record beaten, lost the lead, catch challenged, vote needed, species approved. |
| 📱 **Installable PWA** | Installs to the home screen and the app shell opens offline (useful on a lake with no signal). |
| 👥 **Roles** | Owner, player, and read-only **viewer**. Every role is enforced in the database. |
| 🛠️ **Owner tools** | Approve suggested species, reassign catches, pause or end a game, manage the join code, delete a game (cleans up everything, including stored photos). |

<!-- TODO: add 2–3 phone screenshots here, e.g.
<p align="center">
  <img src="docs/leaderboard.png" width="250"> <img src="docs/feed.png" width="250"> <img src="docs/collection.png" width="250">
</p>
-->

## Tech stack

| Layer | Technology |
|---|---|
| Front end | Vanilla HTML, CSS, and JavaScript. **No framework, no build step.** |
| Auth & data | [Supabase](https://supabase.com): Postgres, Auth, Row-Level Security, RPC functions |
| File storage | Supabase Storage: private catch photos (signed URLs), public avatars and species art |
| Hosting | Cloudflare Workers (static assets served at the edge) |
| Notifications | A separate Cloudflare Worker that receives Supabase database webhooks and sends VAPID Web Push |
| Offline / install | Service worker (network-first app shell) and a web app manifest |
| CI/CD | GitHub Actions runs `wrangler deploy` on every merge to `main` |

## Architecture

```mermaid
flowchart LR
    U["📱 Browser / PWA<br/>HTML · CSS · JS<br/>scoring engine runs here"]
    CF["Cloudflare Worker<br/>static assets"]
    SB[("Supabase<br/>Auth · Postgres + RLS<br/>Storage")]
    PW["Push Worker<br/>(Cloudflare)"]
    PS["Browser push service"]
    GH["GitHub Actions"]

    GH -- "deploy on merge" --> CF
    CF -- "app files" --> U
    U -- "queries · uploads" --> SB
    SB -- "DB webhooks" --> PW
    PW -- "VAPID Web Push" --> PS
    PS -. "notification" .-> U
```

- **The browser is the app.** Each page loads `supabase.js` → `auth.js` → `game.js` and talks to Supabase directly.
- **Security lives in Postgres.** The anon key ships in the browser on purpose. Row-Level Security policies decide what each user can read and write, and owner-only actions go through RPC functions.
- **Notifications are isolated.** The push Worker has its own deploy and its own secrets. If it fails, the game keeps working.

## Engineering highlights

**A scoring engine that is a pure function.** `computeGameScores(game, catches)` in [`game.js`](game.js) turns the game's rules and its approved catches into per-catch breakdowns and per-player totals. Totals are never stored, so edits, deletions, reassignments, and challenge results can't leave the scores out of sync. Every client computes the same standings from the same rows.

**Blocking backdated catches.** First-catch and record bonuses depend on *when* a fish was caught, so a typed-in past time could be used to game them. A catch with a user-entered time is flagged `time_manual`: it still earns base points but is skipped entirely when bonuses are awarded, and the form warns the user before they submit. A catch with no weight recorded (shown as "NA") earns base and first-catch points but can never set a record.

**Database-enforced permissions.** Players can edit only their own catches, and only owners can change game settings or the join code. Viewers get read-only access and don't appear on the leaderboard. Policy bugs found in production, such as an ambiguous `objects.name` column and a missing `SELECT` policy that silently blocked uploads, were fixed with versioned SQL migrations in [`db/`](db/).

**Low running cost.** Storage egress (photo downloads) was the biggest cost, so I:
- resize and compress images in the browser before upload
- cache signed URLs for the browser session
- split the lightweight scoring query from the heavier display query and run them in parallel
- paginate the feed on the server with `.range()`

**An offline shell that doesn't serve stale code.** The service worker precaches the app shell but fetches app files network-first, so a new deploy always takes effect. Supabase and signed-URL requests never go through the cache.

**No framework, on purpose.** There are no dependencies to keep updated and deploys are instant. Shared helpers (pagination, bulk profile fetches, HTML escaping) keep the code from repeating itself.

## Project structure

```
├── *.html               One page per screen (game, catch-submit, player, trip, settings…)
├── supabase.js          Creates the Supabase client (window.sb)
├── auth.js              Auth, lobby, profile, image compression, push subscription, shared helpers
├── game.js              In-game pages: scoring engine, leaderboard, feed, challenges, trips, species collection
├── fish-catalog.js      Suggested species + artwork keys
├── style.css            Design system (tokens + components)
├── sw.js                Service worker: offline app shell
├── manifest.json        PWA manifest
├── assets/fish/         Species artwork
├── db/                  Versioned SQL migrations (schema, RLS policies, grants)
├── push-worker/         Separate Cloudflare Worker: Supabase webhooks → Web Push
└── .github/workflows/   Auto-deploy to Cloudflare on push to main
```

## Running locally

There's no build step. Serve the folder with any static file server:

```bash
python -m http.server 8000
# open http://localhost:8000
```

The app connects to the hosted Supabase project set in `supabase.js`. To run it against your own backend, create a Supabase project, put its URL and publishable key in `supabase.js`, and apply the SQL migrations in `db/`.

> Note: `db/` contains the migrations from the later features (trips, species art, backgrounds). The original v1 schema was created in the Supabase dashboard and isn't exported to this repo yet.

To deploy, run `npx wrangler deploy` (CI does this automatically on merge to `main`). The push Worker has its own setup guide in [`push-worker/README.md`](push-worker/README.md).

## How it was built

Each change started as a scoped ticket (`CP-xx`) listing its goal, the files it touches, and its acceptance criteria. Each ticket got its own `feature/CP-xx-slug` branch with ticket-prefixed commits and merged through a pull request.

| Date (2026) | Milestone |
|---|---|
| Jun 29 | v1: games, species, photo catches, scoring, leaderboard, challenge voting |
| Jun 30 | 15-ticket v2 pass: manual-time anti-cheat, lb/kg/oz input, edit/delete, pagination, viewer role |
| Jul 7–8 | Installable PWA, Web Push pipeline, toggleable and big-fish bonuses, brand redesign |
| Jul 11 | Trips: new data model with RLS, live sessions, catch-rate stat |
| Jul 22–23 | Species collection with artwork catalog, CI/CD auto-deploy |

**Next up:** server-side scoring (parked until it's needed) and a full RLS audit.

---

Built by **Hyrum Ivie**: product, front end, database and security, infrastructure.
<!-- TODO: link your portfolio / LinkedIn here -->

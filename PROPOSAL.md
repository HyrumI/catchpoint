# CatchPoint: CS 2610 Final Project Proposal

## Project Overview
CatchPoint is a web app for running fishing competitions with friends. A host creates a game and sets point values for each species. Players submit catches with photos, and the app keeps score. It replaces group texts and arguments over who is winning.

**Existing work:** I have a personal version in plain HTML/JS on Supabase, with no Express server and scoring done in the browser. For this class I will rebuild it as a new React, Express, and PostgreSQL app, reusing the concept and game rules. The API, database schema, server-side scoring, and React UI will be new.

## Features and Scope
**Core**
- Sign up, log in, and edit a profile
- Create a game, join by code, and manage species and points (host only)
- Submit, edit, and delete catches with photo, species, weight, length, and time
- Leaderboard with bonuses for the first catch and record weight of each species
- Catch feed with filters and pagination
- Challenge a suspicious catch; players vote, and rejected catches lose their points

**Stretch:** live updates with WebSockets, season stats and charts, view-only spectators

**Scope:** This is sized for one person: eight tables, about eight views, and no dependence on outside data. The challenge is in the scoring, permissions, and voting rules. Already knowing the game rules lets me spend my time on the new stack and polish.

## Target Audience
Friends, families, and fishing clubs who want to run a casual competition from their phones, whether for a weekend or a whole season.

## Team
Solo: Hyrum will do all design, development, testing, and deployment.

## Technical Requirements
**Stack** (no substitutions)
- **React SPA** with client-side routing. Views: login/signup, my games, create/join game, game (leaderboard and feed), submit/edit catch, catch detail and voting, player profile, game settings.
- **Express JSON API:**
  - `/api/auth`: sign up, log in, log out
  - `/api/games`: create, join, settings, `/:id/leaderboard`
  - `/api/games/:id/species` and `/api/games/:id/catches`: CRUD
  - `/api/catches/:id/challenge` and `/api/challenges/:id/votes`
- **PostgreSQL tables:** `users`, `sessions`, `games`, `game_members` (users to games, many-to-many), `species` (belongs to a game), `catches` (belongs to a game, user, and species), `challenges` (one per catch), `votes` (one per user per challenge)

**Meaningful database use:** Every screen is driven by related data. Standings are calculated from stored catches using joins and aggregates, so editing or rejecting a catch updates the score. Constraints prevent duplicate memberships and votes.

**Building on class:** The project combines React components, state, and routing with REST APIs, authentication, relational design, and migrations. The server checks permissions on every request.

## AI Use
- **Tool and tasks:** Claude Code for scaffolding, migrations, components, tests, and code review. I will make the design decisions and work one feature at a time.
- **Verification:** I will read every diff, write tests for scoring and permissions, and test each feature in the browser with multiple accounts. I won't keep code I can't explain.
- **To learn:** deploying Express with PostgreSQL, photo uploads, and WebSockets (stretch).
- **Risks:** Hosts may not keep uploaded files, so photos will likely need cloud storage. Ties and edited catches complicate bonuses, so I will build and test scoring early.

## Submission
**Hosted:** a link to the live site and its GitHub repository. I will include demo logins and a game with sample data so every feature, including voting, can be tried right away.

// Adds demo players and a sample game so every feature can be tried right away.
// Safe to run more than once: it stops if the demo account already exists.
// Demo logins: demo@example.com, sam@example.com, jordan@example.com,
// riley@example.com, all with the password "catchpoint".
import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, transaction } from './pool.js';

export const DEMO_PASSWORD = 'catchpoint';
const FISH_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'public', 'assets', 'fish');

const PLAYERS = [
  ['demo', 'Demo Angler'],
  ['sam', 'Sam Rivers'],
  ['jordan', 'Jordan Lake'],
  ['riley', 'Riley Brooks'],
];
// name, points, catalog art
const SPECIES = [
  ['Bonneville Cutthroat', 10, 'bonneville-cutthroat'],
  ['Rainbow Trout', 5, 'rainbow-trout'],
  ['Kokanee Salmon', 8, 'kokanee-salmon'],
  ['Tiger Trout', 15, 'tiger-trout'],
  ['Brown Trout', 12, 'brown-trout'],
  ['Utah Chub', 0, 'utah-chub'],
];
// player, species, weight (lb), length (in), bait, location, hours ago
const CATCHES = [
  [1, 1, 1.8, 15, 'PowerBait', 'Mountain View', 70],
  [2, 0, 2.4, 17, 'Kastmaster', 'Soldier Creek', 66],
  [0, 0, 3.1, 19, 'Worm', 'Strawberry Bay', 50],
  [3, 2, 1.2, 13, 'Wedding Ring', 'The Narrows', 46],
  [0, 1, 2.0, 16, 'PowerBait', 'Strawberry Bay', 30],
  [1, 3, 4.6, 22, 'Rapala', 'Soldier Creek', 26],
  [2, 2, 1.5, 14, 'Wedding Ring', 'The Narrows', 20],
  [3, 0, 3.9, 21, 'Jig', 'Mountain View', 8],
  [0, 4, 2.7, 18, 'Spinner', 'Strawberry Bay', 4],
  [1, 5, 0.4, 7, 'Worm', 'Mountain View', 2],
];
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000);

async function seed() {
  const { rowCount } = await pool.query(`SELECT 1 FROM users WHERE email = 'demo@example.com'`);
  if (rowCount) {
    console.log('demo data already present: nothing to do');
    return;
  }
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const art = {};
  for (const [, , key] of SPECIES) art[key] = await readFile(path.join(FISH_DIR, `${key}.png`));

  await transaction(async (db) => {
    const ids = [];
    for (const [username, name] of PLAYERS) {
      const { rows: [u] } = await db.query('INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id', [`${username}@example.com`, hash]);
      await db.query('INSERT INTO profiles (id, username, display_name) VALUES ($1, $2, $3)', [u.id, username, name]);
      await db.query('INSERT INTO notification_prefs (user_id) VALUES ($1)', [u.id]);
      ids.push(u.id);
    }
    const { rows: [game] } = await db.query(
      `INSERT INTO games (name, owner_id, join_code, code_visible_to_members, first_catch_bonus, record_bonus, record_margin,
                          big_fish_enabled, big_fish_bonus, big_fish_threshold, show_catch_rate)
       VALUES ('Strawberry Reservoir Showdown', $1, 'DEMO42', true, 5, 10, 0.25, true, 5, 4, true) RETURNING id`, [ids[0]]);
    for (const id of ids) await db.query(`INSERT INTO game_members (game_id, user_id, role) VALUES ($1, $2, 'player')`, [game.id, id]);

    const sp = [];
    for (const [name, points, key] of SPECIES) {
      const { rows: [s] } = await db.query(
        `INSERT INTO species (game_id, name, points, catalog_key) VALUES ($1, $2, $3, $4) RETURNING id`, [game.id, name, points, key]);
      sp.push(s.id);
    }
    // A suggestion waiting for the owner, and a valuation request for the 0-point fish.
    await db.query(`INSERT INTO species (game_id, name, points, status, suggested_by) VALUES ($1, 'Yellow Perch', 0, 'pending', $2)`, [game.id, ids[2]]);
    await db.query('INSERT INTO species_requests (species_id, game_id, requested_by) VALUES ($1, $2, $3)', [sp[5], game.id, ids[1]]);

    // An ended trip for Sam so the catch-rate stat has data.
    const { rows: [trip] } = await db.query(
      `INSERT INTO trips (game_id, user_id, status, name, location, started_at, ended_at)
       VALUES ($1, $2, 'ended', 'Opening morning', 'Mountain View', $3, $4) RETURNING id`, [game.id, ids[1], hoursAgo(73), hoursAgo(70)]);

    const catchIds = [];
    for (const [p, s, w, l, bait, loc, h] of CATCHES) {
      const { rows: [c] } = await db.query(
        `INSERT INTO catches (game_id, user_id, species_id, weight, length, bait, location, caught_at, trip_id, is_favorite)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [game.id, ids[p], sp[s], w, l, bait, loc, hoursAgo(h), h === 70 ? trip.id : null, h === 26]);
      const { rows: [img] } = await db.query(`INSERT INTO images (data, content_type, created_by) VALUES ($1, 'image/png', $2) RETURNING id`,
        [art[SPECIES[s][2]], ids[p]]);
      await db.query('INSERT INTO catch_photos (catch_id, image_id, uploaded_by) VALUES ($1, $2, $3)', [c.id, img.id, ids[p]]);
      catchIds.push(c.id);
    }
    // An open challenge on Riley's big cutthroat with one vote each way.
    const { rows: [ch] } = await db.query('INSERT INTO challenges (catch_id, opened_by) VALUES ($1, $2) RETURNING id', [catchIds[7], ids[1]]);
    await db.query(`UPDATE catches SET status = 'challenged' WHERE id = $1`, [catchIds[7]]);
    await db.query(`INSERT INTO challenge_votes (challenge_id, user_id, vote) VALUES ($1, $2, 'remove'), ($1, $3, 'keep')`, [ch.id, ids[1], ids[3]]);
  });
  console.log('seeded demo data: log in as demo@example.com / catchpoint');
}

seed()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());

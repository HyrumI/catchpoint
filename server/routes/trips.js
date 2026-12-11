// Trips: start one, quick-add draft catches while fishing, then end the trip
// to turn every draft into a real catch at once.
import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { requireActive, requireMember, requirePlayer } from '../lib/access.js';
import { deleteOrphanImages, fileOf, saveImage, upload } from '../lib/images.js';
import { measurements, resolveSpecies } from '../lib/catchFields.js';
import { notifyNewCatch, notifyOwnerReview } from '../lib/push.js';
import { badRequest, conflict, forbidden, notFound, str, uuid } from '../http.js';

export const gameTrips = Router({ mergeParams: true });   // /api/games/:id/trips
export const trips = Router();                            // /api/trips, /api/trip-entries

const TRIP_COLS = 'id, game_id, user_id, status, name, location, notes, started_at, ended_at';
const ENTRY_SELECT = `
  SELECT e.id, e.caught_at, e.species_id, e.weight, e.length, e.bait, e.location, s.name AS species_name,
         CASE WHEN e.photo_image_id IS NULL THEN NULL ELSE '/api/images/' || e.photo_image_id END AS photo_url
    FROM trip_entries e LEFT JOIN species s ON s.id = e.species_id`;

// What a draft still needs before it can be submitted (null = ready).
export function entryMissing(e, game) {
  const miss = [];
  if (!e.species_id) miss.push('species');
  if (game.weight_required && e.weight == null) miss.push('weight');
  if (game.length_required && e.length == null) miss.push('length');
  if (!e.photo_url) miss.push('photo');
  return miss.length ? miss.join(', ') : null;
}

async function loadTrip(id, userId, { mine = false } = {}) {
  const { rows: [t] } = await query(`SELECT ${TRIP_COLS} FROM trips WHERE id = $1`, [uuid(id, 'Trip not found.')]);
  if (!t) throw notFound('Trip not found.');
  const access = await requireMember(t.game_id, userId);
  if (mine && t.user_id !== userId) throw forbidden('That is not your trip.');
  return { trip: t, ...access };
}

async function entriesOf(tripId) {
  const { rows } = await query(`${ENTRY_SELECT} WHERE e.trip_id = $1 ORDER BY e.caught_at, e.id`, [tripId]);
  return rows;
}

// Your active trip in this game (with its drafts), or null.
gameTrips.get('/active', async (req, res) => {
  const { game } = await requirePlayer(req.params.id, req.user.id);
  const { rows: [t] } = await query(`SELECT ${TRIP_COLS} FROM trips WHERE game_id = $1 AND user_id = $2 AND status = 'active'`, [game.id, req.user.id]);
  res.json({ trip: t || null, entries: t ? (await entriesOf(t.id)).map((e) => ({ ...e, missing: entryMissing(e, game) })) : [] });
});

// A player's ended trips (the trips panel on the player page).
gameTrips.get('/', async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  const user = uuid(req.query.user, 'Player not found.');
  const { rows } = await query(
    `SELECT t.id, t.name, t.location, t.started_at, t.ended_at,
            (SELECT COUNT(*) FROM catches c WHERE c.trip_id = t.id)::int AS catches
       FROM trips t WHERE t.game_id = $1 AND t.user_id = $2 AND t.status = 'ended' ORDER BY t.started_at DESC`,
    [game.id, user]);
  res.json({ trips: rows });
});

gameTrips.post('/', async (req, res) => {
  const { game } = await requirePlayer(req.params.id, req.user.id);
  requireActive(game);
  const { rows: [t] } = await query(
    `INSERT INTO trips (game_id, user_id, name, location, notes) VALUES ($1, $2, $3, $4, $5) RETURNING ${TRIP_COLS}`,
    [game.id, req.user.id, str(req.body.name, { max: 80, nullable: true }), str(req.body.location, { max: 120, nullable: true }),
      str(req.body.notes, { max: 2000, nullable: true })],
  ).catch((err) => { if (err.code === '23505') throw conflict('You already have a trip going in this game.'); throw err; });
  res.status(201).json({ trip: t });
});

// One trip with its catches (the trip view page).
trips.get('/trips/:tid', async (req, res) => {
  const { trip, game } = await loadTrip(req.params.tid, req.user.id);
  const { rows: catches } = await query(
    `SELECT c.id, c.weight, c.length, c.caught_at, c.status, s.name AS species_name,
            (SELECT '/api/images/' || cp.image_id FROM catch_photos cp WHERE cp.catch_id = c.id ORDER BY cp.created_at LIMIT 1) AS photo_url
       FROM catches c LEFT JOIN species s ON s.id = c.species_id WHERE c.trip_id = $1 ORDER BY c.caught_at`, [trip.id]);
  res.json({ trip, catches, game });
});

trips.patch('/trips/:tid', async (req, res) => {
  const { trip } = await loadTrip(req.params.tid, req.user.id, { mine: true });
  await query('UPDATE trips SET name = $2 WHERE id = $1', [trip.id, str(req.body.name, { max: 80, nullable: true })]);
  res.json({ ok: true });
});

// Discard an active trip, or delete an ended one (?with_catches=1 deletes its catches too).
trips.delete('/trips/:tid', async (req, res) => {
  const { trip } = await loadTrip(req.params.tid, req.user.id, { mine: true });
  await transaction(async (db) => {
    if (req.query.with_catches === '1') await db.query('DELETE FROM catches WHERE trip_id = $1 AND user_id = $2', [trip.id, trip.user_id]);
    await db.query('DELETE FROM trips WHERE id = $1', [trip.id]);
  });
  await deleteOrphanImages();
  res.json({ ok: true });
});

// Quick add: a blank draft stamped with the current time.
trips.post('/trips/:tid/entries', async (req, res) => {
  const { trip } = await loadTrip(req.params.tid, req.user.id, { mine: true });
  if (trip.status !== 'active') throw badRequest('This trip has ended.');
  const { rows: [e] } = await query('INSERT INTO trip_entries (trip_id) VALUES ($1) RETURNING id', [trip.id]);
  res.status(201).json(e);
});

async function loadEntry(id, userId) {
  const { rows: [e] } = await query('SELECT id, trip_id FROM trip_entries WHERE id = $1', [uuid(id, 'Entry not found.')]);
  if (!e) throw notFound('Entry not found.');
  const { trip, game } = await loadTrip(e.trip_id, userId, { mine: true });
  if (trip.status !== 'active') throw badRequest('This trip has ended.');
  return { entry: e, trip, game };
}

trips.patch('/trip-entries/:eid', upload.fields([{ name: 'photo', maxCount: 1 }]), async (req, res) => {
  const { entry, game } = await loadEntry(req.params.eid, req.user.id);
  const { weight, length } = measurements(req.body, { ...game, weight_required: false, length_required: false });
  const created = await transaction(async (db) => {
    let sp = null;
    if (req.body.species_id) sp = await resolveSpecies(db, game.id, req.body, req.user.id);
    const file = fileOf(req, 'photo');
    const imageId = file ? await saveImage(db, file, req.user.id) : null;
    await db.query(
      `UPDATE trip_entries SET weight = $2, length = $3, bait = $4, location = $5,
              species_id = COALESCE($6, species_id), photo_image_id = COALESCE($7, photo_image_id) WHERE id = $1`,
      [entry.id, weight, length, str(req.body.bait, { max: 80, nullable: true }), str(req.body.location, { max: 120, nullable: true }),
        sp?.id ?? null, imageId]);
    return sp?.created ? sp : null;
  });
  if (created) notifyOwnerReview(game.id, req.user.id, 'New species suggestion', `"${created.name}" was suggested in {game}.`);
  await deleteOrphanImages();
  res.json({ ok: true });
});

trips.delete('/trip-entries/:eid', async (req, res) => {
  const { entry } = await loadEntry(req.params.eid, req.user.id);
  await query('DELETE FROM trip_entries WHERE id = $1', [entry.id]);
  await deleteOrphanImages();
  res.json({ ok: true });
});

// End the trip: every draft becomes a catch (all must be complete). The trip
// ends at the last catch's time, so filling in details later doesn't inflate
// its length; a skunked trip ends now.
trips.post('/trips/:tid/end', async (req, res) => {
  const { trip, game } = await loadTrip(req.params.tid, req.user.id, { mine: true });
  if (trip.status !== 'active') throw badRequest('This trip has already ended.');
  requireActive(game);
  const entries = await entriesOf(trip.id);
  const incomplete = entries.filter((e) => entryMissing(e, game));
  if (incomplete.length) throw badRequest(`${incomplete.length} catch(es) still need required details — edit them before submitting.`);

  const ids = await transaction(async (db) => {
    const out = [];
    for (const e of entries) {
      const { rows: [c] } = await db.query(
        `INSERT INTO catches (game_id, user_id, species_id, weight, length, bait, location, caught_at, time_manual, status, trip_id)
         SELECT $1, $2, species_id, weight, length, bait, COALESCE(location, $4), caught_at, false, 'approved', trip_id
           FROM trip_entries WHERE id = $3 RETURNING id`,
        [game.id, req.user.id, e.id, trip.location]);
      await db.query(
        `INSERT INTO catch_photos (catch_id, image_id, uploaded_by) SELECT $1, photo_image_id, $2 FROM trip_entries WHERE id = $3`,
        [c.id, req.user.id, e.id]);
      out.push(c.id);
    }
    await db.query('DELETE FROM trip_entries WHERE trip_id = $1', [trip.id]);
    const endedAt = entries.length ? entries[entries.length - 1].caught_at : new Date();
    await db.query(`UPDATE trips SET status = 'ended', ended_at = $2 WHERE id = $1`, [trip.id, endedAt]);
    return out;
  });
  for (const id of ids) notifyNewCatch(id);
  res.json({ ok: true, catches: ids.length });
});

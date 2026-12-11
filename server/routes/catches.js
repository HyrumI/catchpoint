import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { requireActive, requireCatch, requireMember, requirePlayer } from '../lib/access.js';
import { deleteOrphanImages, fileOf, saveImage, upload } from '../lib/images.js';
import { measurements, parseCatchTime, resolveSpecies } from '../lib/catchFields.js';
import { notifyNewCatch, notifyOwnerReview } from '../lib/push.js';
import { badRequest, forbidden, isUuid, str } from '../http.js';
import { loadBoard } from './board.js';

export const gameCatches = Router({ mergeParams: true });   // /api/games/:id/catches
export const catches = Router();                            // /api/catches

const photoUpload = upload.fields([{ name: 'photo', maxCount: 1 }]);

// Your past bait and location values in this game, for the form's suggestions.
gameCatches.get('/suggestions', async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  const { rows } = await query(
    `SELECT array(SELECT DISTINCT trim(bait) FROM catches WHERE game_id = $1 AND user_id = $2 AND coalesce(trim(bait), '') <> '' ORDER BY 1) AS baits,
            array(SELECT DISTINCT trim(location) FROM catches WHERE game_id = $1 AND user_id = $2 AND coalesce(trim(location), '') <> '' ORDER BY 1) AS locations`,
    [game.id, req.user.id]);
  res.json(rows[0]);
});

// Submit a catch (photo required).
gameCatches.post('/', photoUpload, async (req, res) => {
  const { game } = await requirePlayer(req.params.id, req.user.id);
  requireActive(game);
  const photo = fileOf(req, 'photo');
  if (!photo) throw badRequest('A photo is required.');
  const { weight, length } = measurements(req.body, game);
  const manual = !!req.body.caught_at;
  const caughtAt = manual ? parseCatchTime(req.body.caught_at) : new Date();

  const result = await transaction(async (db) => {
    const sp = await resolveSpecies(db, game.id, req.body, req.user.id);
    const { rows: [c] } = await db.query(
      `INSERT INTO catches (game_id, user_id, species_id, weight, length, bait, location, caught_at, time_manual, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'approved') RETURNING id`,
      [game.id, req.user.id, sp.id, weight, length, str(req.body.bait, { max: 80, nullable: true }),
        str(req.body.location, { max: 120, nullable: true }), caughtAt, manual]);
    const imageId = await saveImage(db, photo, req.user.id);
    await db.query('INSERT INTO catch_photos (catch_id, image_id, uploaded_by) VALUES ($1, $2, $3)', [c.id, imageId, req.user.id]);
    return { id: c.id, sp };
  });
  notifyNewCatch(result.id);
  if (result.sp.created) notifyOwnerReview(game.id, req.user.id, 'New species suggestion', `"${result.sp.name}" was suggested in {game}.`);
  res.status(201).json({ id: result.id, pending: result.sp.pending });
});

// One catch, scored in the context of its game, plus challenge votes.
catches.get('/:cid', async (req, res) => {
  const { catch: c, game, isOwner } = await requireCatch(req.params.cid, req.user.id);
  const board = await loadBoard(game.id, game);
  const row = board.catches.find((x) => x.id === c.id);
  let votes = [];
  if (row.challenge) {
    ({ rows: votes } = await query('SELECT user_id, vote FROM challenge_votes WHERE challenge_id = $1', [row.challenge.id]));
  }
  const voters = Object.values(board.profiles).filter((p) => p.role && p.role !== 'viewer').length;
  res.json({ catch: row, angler: board.profiles[c.user_id] || null, votes, voters, game, isOwner });
});

// Edit your own catch. A new photo is added (photos are never replaced).
catches.patch('/:cid', photoUpload, async (req, res) => {
  const { catch: c, game } = await requireCatch(req.params.cid, req.user.id);
  if (c.user_id !== req.user.id) throw forbidden('You can only edit your own catches.');
  const { weight, length } = measurements(req.body, game);
  const { rows: [orig] } = await query('SELECT caught_at, time_manual FROM catches WHERE id = $1', [c.id]);
  let caughtAt = orig.caught_at, manual = orig.time_manual;
  if (req.body.caught_at && req.body.time_changed === 'true') { caughtAt = parseCatchTime(req.body.caught_at); manual = true; }

  const sp = await transaction(async (db) => {
    const sp = await resolveSpecies(db, game.id, req.body, req.user.id);
    await db.query(
      `UPDATE catches SET species_id = $2, weight = $3, length = $4, bait = $5, location = $6, caught_at = $7, time_manual = $8 WHERE id = $1`,
      [c.id, sp.id, weight, length, str(req.body.bait, { max: 80, nullable: true }), str(req.body.location, { max: 120, nullable: true }), caughtAt, manual]);
    const photo = fileOf(req, 'photo');
    if (photo) {
      const imageId = await saveImage(db, photo, req.user.id);
      await db.query('INSERT INTO catch_photos (catch_id, image_id, uploaded_by) VALUES ($1, $2, $3)', [c.id, imageId, req.user.id]);
    }
    return sp;
  });
  if (sp.created) notifyOwnerReview(game.id, req.user.id, 'New species suggestion', `"${sp.name}" was suggested in {game}.`);
  res.json({ ok: true, pending: sp.pending });
});

// Add a photo (the angler defending a challenged catch, or while editing).
catches.post('/:cid/photos', photoUpload, async (req, res) => {
  const { catch: c } = await requireCatch(req.params.cid, req.user.id);
  if (c.user_id !== req.user.id) throw forbidden('Only the angler can add photos.');
  const photo = fileOf(req, 'photo');
  if (!photo) throw badRequest('Choose a photo first.');
  await transaction(async (db) => {
    const imageId = await saveImage(db, photo, req.user.id);
    await db.query('INSERT INTO catch_photos (catch_id, image_id, uploaded_by) VALUES ($1, $2, $3)', [c.id, imageId, req.user.id]);
  });
  res.status(201).json({ ok: true });
});

catches.post('/:cid/favorite', async (req, res) => {
  const { catch: c } = await requireCatch(req.params.cid, req.user.id);
  if (c.user_id !== req.user.id) throw forbidden('You can only favorite your own catches.');
  const { rows: [r] } = await query('UPDATE catches SET is_favorite = $2 WHERE id = $1 RETURNING is_favorite', [c.id, req.body?.favorite === true]);
  res.json(r);
});

// Delete: the angler, or the game owner (from Reassign catches).
catches.delete('/:cid', async (req, res) => {
  const { catch: c, isOwner } = await requireCatch(req.params.cid, req.user.id);
  if (c.user_id !== req.user.id && !isOwner) throw forbidden('You can only delete your own catches.');
  await query('DELETE FROM catches WHERE id = $1', [c.id]);
  await deleteOrphanImages();
  res.json({ ok: true });
});

// Owner: move a catch to another species (used for orphaned catches).
catches.post('/:cid/reassign', async (req, res) => {
  const { catch: c, isOwner, game } = await requireCatch(req.params.cid, req.user.id);
  if (!isOwner) throw forbidden('Only the game owner can reassign catches.');
  const sid = req.body?.species_id;
  if (!isUuid(sid)) throw badRequest('Pick a species.');
  const { rowCount } = await query(`SELECT 1 FROM species WHERE id = $1 AND game_id = $2 AND status = 'active'`, [sid, game.id]);
  if (!rowCount) throw badRequest('Pick an active species.');
  await query('UPDATE catches SET species_id = $2 WHERE id = $1', [c.id, sid]);
  res.json({ ok: true });
});



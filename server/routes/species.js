import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { requireMember, requireOwner, requirePlayer } from '../lib/access.js';
import { deleteOrphanImages, fileOf, saveImage, upload } from '../lib/images.js';
import { notifyOwnerReview, notifySubmissionDecision } from '../lib/push.js';
import { badRequest, conflict, forbidden, int, notFound, onUnique, optNum, str, uuid } from '../http.js';

export const gameSpecies = Router({ mergeParams: true });   // /api/games/:id/...
export const species = Router();                            // /api/species, /api/species-requests

const artUpload = upload.fields([{ name: 'image', maxCount: 1 }]);
const dupName = (name) => onUnique(`A species named "${name}" already exists in this game.`);

async function loadSpecies(id, userId) {
  const { rows: [sp] } = await query('SELECT id, game_id, name, points, status, suggested_by FROM species WHERE id = $1', [uuid(id, 'Species not found.')]);
  if (!sp) throw notFound('Species not found.');
  return { sp, ...(await requireMember(sp.game_id, userId)) };
}

// Owner adds an active species (catalog art or an uploaded image).
gameSpecies.post('/species', artUpload, async (req, res) => {
  const { game } = await requireOwner(req.params.id, req.user.id);
  const name = str(req.body.name, { max: 60, required: true, label: 'Species name' });
  const points = int(req.body.points ?? 0, 'Points');
  const file = fileOf(req, 'image');
  const row = await transaction(async (db) => {
    const imageId = file ? await saveImage(db, file, req.user.id) : null;
    const { rows: [r] } = await db.query(
      `INSERT INTO species (game_id, name, points, status, catalog_key, image_id) VALUES ($1, $2, $3, 'active', $4, $5) RETURNING id`,
      [game.id, name, points, file ? null : str(req.body.catalog_key, { max: 60, nullable: true }), imageId]).catch(dupName(name));
    return r;
  });
  res.status(201).json(row);
});

// Owner edits: any of name, points, big_fish_threshold, catalog_key, description, image.
species.patch('/species/:sid', artUpload, async (req, res) => {
  const { sp, isOwner } = await loadSpecies(req.params.sid, req.user.id);
  if (!isOwner) throw forbidden('Only the game owner can edit species.');
  const b = req.body, sets = [], vals = [sp.id];
  const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ('name' in b) set('name', str(b.name, { max: 60, required: true, label: 'Species name' }));
  if ('points' in b) set('points', int(b.points, 'Points'));
  if ('big_fish_threshold' in b) set('big_fish_threshold', optNum(b.big_fish_threshold, 'Big fish threshold', { min: 0 }));
  if ('description' in b) set('description', str(b.description, { max: 4000, nullable: true }));
  if ('catalog_key' in b) {
    const key = str(b.catalog_key, { max: 60, nullable: true });
    set('catalog_key', key);
    if (key) set('image_id', null);       // picking catalog art drops the custom image
  }
  await transaction(async (db) => {
    const file = fileOf(req, 'image');
    if (file) { set('image_id', await saveImage(db, file, req.user.id)); set('catalog_key', null); }
    if (sets.length) await db.query(`UPDATE species SET ${sets.join(', ')} WHERE id = $1`, vals).catch(dupName(b.name));
  });
  await deleteOrphanImages();
  res.json({ ok: true });
});

// Remove a species. Its catches stay, with no species, in the reassign pool.
species.delete('/species/:sid', async (req, res) => {
  const { sp, isOwner } = await loadSpecies(req.params.sid, req.user.id);
  if (!isOwner) throw forbidden('Only the game owner can remove species.');
  await query('DELETE FROM species WHERE id = $1', [sp.id]);
  await deleteOrphanImages();
  res.json({ ok: true });
});

// Owner decision on a player's suggestion: approve (with final name + points) or reject.
species.post('/species/:sid/decision', async (req, res) => {
  const { sp, isOwner } = await loadSpecies(req.params.sid, req.user.id);
  if (!isOwner) throw forbidden('Only the game owner can decide.');
  if (sp.status !== 'pending') throw badRequest('That species is no longer pending.');
  if (req.body?.decision === 'approve') {
    const name = str(req.body.name, { max: 60, required: true, label: 'Species name' });
    const points = int(req.body.points, 'Points');
    await query(`UPDATE species SET name = $2, points = $3, status = 'active' WHERE id = $1`, [sp.id, name, points])
      .catch(onUnique(`"${name}" already exists as a species.`));
    notifySubmissionDecision(sp.game_id, sp.suggested_by, 'Species approved', `Your suggestion "${name}" was approved in {game}.`);
  } else if (req.body?.decision === 'reject') {
    await query(`UPDATE species SET status = 'rejected' WHERE id = $1`, [sp.id]);
    notifySubmissionDecision(sp.game_id, sp.suggested_by, 'Species rejected', `Your suggestion "${sp.name}" was rejected in {game}.`);
  } else throw badRequest('Approve or reject.');
  res.json({ ok: true });
});

// A player asks the owner to put a value on a 0-point species.
species.post('/species/:sid/valuation', async (req, res) => {
  const { sp, isViewer } = await loadSpecies(req.params.sid, req.user.id);
  if (isViewer) throw forbidden('Viewers can’t do that.');
  if (sp.status !== 'active' || sp.points !== 0) throw badRequest('Only active 0-point species can be valued.');
  await query(`INSERT INTO species_requests (species_id, game_id, requested_by) VALUES ($1, $2, $3)`, [sp.id, sp.game_id, req.user.id])
    .catch(onUnique('You already asked the owner to value this fish.'));
  notifyOwnerReview(sp.game_id, req.user.id, 'Valuation request', 'Someone asked you to value a fish in {game}.');
  res.status(201).json({ ok: true });
});

// A player appeals a rejected species once; it goes back to the owner as pending.
species.post('/species/:sid/appeal', async (req, res) => {
  const { sp, isViewer } = await loadSpecies(req.params.sid, req.user.id);
  if (isViewer) throw forbidden('Viewers can’t do that.');
  if (sp.status !== 'rejected') throw badRequest('Only rejected species can be appealed.');
  await transaction(async (db) => {
    await db.query('INSERT INTO species_appeals (species_id, game_id, appealed_by) VALUES ($1, $2, $3)', [sp.id, sp.game_id, req.user.id])
      .catch(onUnique('You already appealed this species.'));
    await db.query(`UPDATE species SET status = 'pending' WHERE id = $1`, [sp.id]);
  });
  notifyOwnerReview(sp.game_id, req.user.id, 'Species appeal', 'Someone appealed a rejected species in {game}.');
  res.status(201).json({ ok: true });
});

// What the caller has already asked for (to hide the buttons after one use).
gameSpecies.get('/my-requests', async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  const [{ rows: requests }, { rows: appeals }] = await Promise.all([
    query('SELECT species_id, status FROM species_requests WHERE game_id = $1 AND requested_by = $2', [game.id, req.user.id]),
    query('SELECT species_id FROM species_appeals WHERE game_id = $1 AND appealed_by = $2', [game.id, req.user.id]),
  ]);
  res.json({ requests, appeals: appeals.map((a) => a.species_id) });
});

// Owner review queue: pending suggestions and valuation requests.
gameSpecies.get('/review', async (req, res) => {
  const { game } = await requireOwner(req.params.id, req.user.id);
  const [{ rows: pending }, { rows: requests }] = await Promise.all([
    query(`SELECT s.id, s.name, p.username AS suggested_by_username FROM species s LEFT JOIN profiles p ON p.id = s.suggested_by
            WHERE s.game_id = $1 AND s.status = 'pending' ORDER BY s.created_at`, [game.id]),
    query(`SELECT r.id, r.species_id, s.name AS species_name, s.points, p.username AS requested_by_username
             FROM species_requests r JOIN species s ON s.id = r.species_id JOIN profiles p ON p.id = r.requested_by
            WHERE r.game_id = $1 AND r.status = 'pending' ORDER BY r.created_at`, [game.id]),
  ]);
  res.json({ pending, requests });
});

// Owner answers a valuation request. Approving prices the species and closes
// every pending request for it.
species.post('/species-requests/:rid', async (req, res) => {
  const { rows: [r] } = await query('SELECT id, species_id, game_id, requested_by, status FROM species_requests WHERE id = $1', [uuid(req.params.rid, 'Request not found.')]);
  if (!r) throw notFound('Request not found.');
  await requireOwner(r.game_id, req.user.id);
  if (r.status !== 'pending') throw conflict('That request was already answered.');
  if (req.body?.decision === 'approve') {
    const points = int(req.body.points, 'Points');
    const { rows: closed } = await transaction(async (db) => {
      await db.query(`UPDATE species SET points = $2, status = 'active' WHERE id = $1`, [r.species_id, points]);
      return db.query(`UPDATE species_requests SET status = 'approved', resolved_at = now() WHERE species_id = $1 AND status = 'pending' RETURNING requested_by`, [r.species_id]);
    });
    for (const c of closed) notifySubmissionDecision(r.game_id, c.requested_by, 'Valuation approved', 'Your valuation request in {game} was approved.');
  } else if (req.body?.decision === 'deny') {
    await query(`UPDATE species_requests SET status = 'denied', resolved_at = now() WHERE id = $1`, [r.id]);
    notifySubmissionDecision(r.game_id, r.requested_by, 'Valuation denied', 'Your valuation request in {game} was denied.');
  } else throw badRequest('Approve or deny.');
  res.json({ ok: true });
});

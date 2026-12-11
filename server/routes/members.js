import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { requireMember, requireOwner } from '../lib/access.js';
import { deleteOrphanImages, fileOf, saveImage, upload } from '../lib/images.js';
import { memberProfiles } from '../lib/profiles.js';
import { badRequest, str, uuid } from '../http.js';

const router = Router({ mergeParams: true });   // /api/games/:id/members

router.get('/', async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  res.json({ members: await memberProfiles(game.id), owner_id: game.owner_id });
});

// Your in-game name and background photo.
router.patch('/me', upload.fields([{ name: 'background', maxCount: 1 }]), async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  await transaction(async (db) => {
    if ('display_name' in req.body) {
      await db.query('UPDATE game_members SET display_name = $3 WHERE game_id = $1 AND user_id = $2',
        [game.id, req.user.id, str(req.body.display_name, { max: 60, nullable: true })]);
    }
    const file = fileOf(req, 'background');
    if (file) {
      const id = await saveImage(db, file, req.user.id);
      await db.query('UPDATE game_members SET background_image_id = $3 WHERE game_id = $1 AND user_id = $2', [game.id, req.user.id, id]);
    } else if (req.body.remove_background === 'true') {
      await db.query('UPDATE game_members SET background_image_id = NULL WHERE game_id = $1 AND user_id = $2', [game.id, req.user.id]);
    }
  });
  await deleteOrphanImages();
  const { rows: [m] } = await query(
    `SELECT display_name, CASE WHEN background_image_id IS NULL THEN NULL ELSE '/api/images/' || background_image_id END AS background_url
       FROM game_members WHERE game_id = $1 AND user_id = $2`, [game.id, req.user.id]);
  res.json(m);
});

// Owner removes a member and all of their catches.
router.delete('/:uid', async (req, res) => {
  const { game } = await requireOwner(req.params.id, req.user.id);
  const uid = uuid(req.params.uid, 'Member not found.');
  if (uid === game.owner_id) throw badRequest('The owner can’t be removed.');
  await transaction(async (db) => {
    await db.query('DELETE FROM catches WHERE game_id = $1 AND user_id = $2', [game.id, uid]);
    await db.query('DELETE FROM trips WHERE game_id = $1 AND user_id = $2', [game.id, uid]);
    await db.query('DELETE FROM game_members WHERE game_id = $1 AND user_id = $2', [game.id, uid]);
  });
  await deleteOrphanImages();
  res.json({ ok: true });
});

export default router;

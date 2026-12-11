import { Router } from 'express';
import { query } from '../db/pool.js';
import { notFound, uuid } from '../http.js';

const router = Router();

// Catch and trip photos are only for members of that game; avatars, species
// art and backgrounds are for any logged-in user.
router.get('/:id', async (req, res) => {
  const id = uuid(req.params.id);
  const { rows: [img] } = await query(
    `SELECT i.data, i.content_type,
            COALESCE(
              (SELECT c.game_id FROM catch_photos cp JOIN catches c ON c.id = cp.catch_id WHERE cp.image_id = i.id LIMIT 1),
              (SELECT t.game_id FROM trip_entries e JOIN trips t ON t.id = e.trip_id WHERE e.photo_image_id = i.id LIMIT 1)
            ) AS private_game
       FROM images i WHERE i.id = $1`,
    [id],
  );
  if (!img) throw notFound();
  if (img.private_game) {
    const { rowCount } = await query('SELECT 1 FROM game_members WHERE game_id = $1 AND user_id = $2', [img.private_game, req.user.id]);
    if (!rowCount) throw notFound();
  }
  res.set({
    'Content-Type': img.content_type,
    'Cache-Control': 'private, max-age=31536000, immutable', // image ids never change content
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(img.data);
});

export default router;

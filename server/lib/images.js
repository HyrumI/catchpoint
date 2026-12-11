import multer from 'multer';
import { query } from '../db/pool.js';
import { badRequest } from '../http.js';

const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// Accepts multipart forms with image fields; files stay in memory then go to Postgres.
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (TYPES.includes(file.mimetype)) cb(null, true);
    else cb(badRequest('Images must be JPEG, PNG, WebP or GIF.'));
  },
});

export const fileOf = (req, field) => req.files?.[field]?.[0] ?? (req.file?.fieldname === field ? req.file : null);

export async function saveImage(db, file, userId) {
  const { rows: [img] } = await db.query(
    'INSERT INTO images (data, content_type, created_by) VALUES ($1, $2, $3) RETURNING id',
    [file.buffer, file.mimetype, userId],
  );
  return img.id;
}

export const imageUrl = (id) => (id ? `/api/images/${id}` : null);

// Images nothing points at any more (after a delete or replacement).
export async function deleteOrphanImages(db = { query }) {
  await db.query(`
    DELETE FROM images i
     WHERE i.created_at < now() - interval '1 minute'
       AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.avatar_image_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM catch_photos cp WHERE cp.image_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM species s WHERE s.image_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM game_members m WHERE m.background_image_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM trip_entries e WHERE e.photo_image_id = i.id)`);
}

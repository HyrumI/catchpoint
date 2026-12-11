import { query } from '../db/pool.js';

// { userId -> { id, username, display_name, avatar_url, game_name } } for members of a game.
// game_name is the per-game display name override, if any.
export async function memberProfiles(gameId) {
  const { rows } = await query(
    `SELECT p.id, p.username, p.display_name, m.display_name AS game_name, m.role,
            CASE WHEN p.avatar_image_id IS NULL THEN NULL ELSE '/api/images/' || p.avatar_image_id END AS avatar_url
       FROM game_members m JOIN profiles p ON p.id = m.user_id
      WHERE m.game_id = $1`,
    [gameId],
  );
  return rows;
}

// Profiles for any set of ids (catches can belong to people who left the game).
export async function profilesById(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { rows } = await query(
    `SELECT p.id, p.username, p.display_name,
            CASE WHEN p.avatar_image_id IS NULL THEN NULL ELSE '/api/images/' || p.avatar_image_id END AS avatar_url
       FROM profiles p WHERE p.id = ANY($1::uuid[])`,
    [unique],
  );
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

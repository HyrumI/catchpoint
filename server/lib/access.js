import { query } from '../db/pool.js';
import { forbidden, notFound, uuid } from '../http.js';

export const GAME_COLS = `g.id, g.name, g.owner_id, (g.password_hash IS NOT NULL) AS has_password, g.status,
  g.first_catch_bonus, g.first_catch_enabled, g.record_bonus, g.record_enabled, g.record_margin,
  g.big_fish_enabled, g.big_fish_bonus, g.big_fish_threshold, g.weight_required, g.weight_unit,
  g.length_required, g.length_unit, g.show_species_count, g.show_total_catches, g.show_biggest_fish,
  g.show_catch_rate, g.min_trip_minutes, g.join_code, g.code_visible_to_members, g.created_at`;

// Loads a game plus the caller's membership. Non-members get 404.
// Returns { game, role: 'player'|'viewer', isOwner, isViewer }.
export async function requireMember(gameId, userId) {
  const { rows: [row] } = await query(
    `SELECT ${GAME_COLS}, m.role
       FROM games g LEFT JOIN game_members m ON m.game_id = g.id AND m.user_id = $2
      WHERE g.id = $1`,
    [uuid(gameId, 'Game not found.'), userId],
  );
  if (!row || !row.role) throw notFound(row ? 'You are not a member of this game.' : 'Game not found.');
  const { role, ...game } = row;
  return { game, role, isOwner: game.owner_id === userId, isViewer: role === 'viewer' };
}

export async function requirePlayer(gameId, userId) {
  const access = await requireMember(gameId, userId);
  if (access.isViewer) throw forbidden('Viewers can’t do that.');
  return access;
}

export async function requireOwner(gameId, userId) {
  const access = await requireMember(gameId, userId);
  if (!access.isOwner) throw forbidden('Only the game owner can do that.');
  return access;
}

export function requireActive(game) {
  if ((game.status || 'active') !== 'active') throw forbidden('This game is not accepting new catches right now.');
}

// A catch's game id + owner, checked against the caller's membership.
export async function requireCatch(catchId, userId) {
  const { rows: [c] } = await query('SELECT id, game_id, user_id, status FROM catches WHERE id = $1', [uuid(catchId, 'Catch not found.')]);
  if (!c) throw notFound('Catch not found.');
  return { catch: c, ...(await requireMember(c.game_id, userId)) };
}

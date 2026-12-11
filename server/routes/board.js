// Everything a game page needs in one request: members, species, every catch
// (with photos, challenge state and its score breakdown) and the leaderboard.
// Scores are computed here from the raw rows on every request.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireMember } from '../lib/access.js';
import { computeCatchRate, computeGameScores } from '../lib/scoring.js';
import { memberProfiles, profilesById } from '../lib/profiles.js';

const router = Router({ mergeParams: true });

export const CATCH_SELECT = `
  SELECT c.id, c.game_id, c.user_id, c.species_id, c.weight, c.length, c.bait, c.location, c.caught_at,
         c.time_manual, c.status, c.is_favorite, c.trip_id, c.created_at,
         CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object(
           'id', s.id, 'name', s.name, 'status', s.status, 'points', s.points,
           'big_fish_threshold', s.big_fish_threshold, 'catalog_key', s.catalog_key,
           'image_url', CASE WHEN s.image_id IS NULL THEN NULL ELSE '/api/images/' || s.image_id END) END AS species,
         COALESCE((SELECT json_agg(json_build_object('id', cp.id, 'url', '/api/images/' || cp.image_id, 'uploaded_by', cp.uploaded_by)
                                   ORDER BY cp.created_at)
                     FROM catch_photos cp WHERE cp.catch_id = c.id), '[]') AS photos,
         (SELECT json_build_object('id', ch.id, 'status', ch.status, 'result', ch.result, 'resolved_by', ch.resolved_by, 'opened_by', ch.opened_by)
            FROM challenges ch WHERE ch.catch_id = c.id) AS challenge
    FROM catches c LEFT JOIN species s ON s.id = c.species_id`;

export async function loadBoard(gameId, game) {
  const [{ rows: catches }, members, { rows: species }, { rows: trips }] = await Promise.all([
    query(`${CATCH_SELECT} WHERE c.game_id = $1 ORDER BY c.caught_at DESC, c.id`, [gameId]),
    memberProfiles(gameId),
    query(`SELECT s.id, s.name, s.points, s.status, s.big_fish_threshold, s.catalog_key, s.description, s.suggested_by, s.created_at,
                  CASE WHEN s.image_id IS NULL THEN NULL ELSE '/api/images/' || s.image_id END AS image_url
             FROM species s WHERE s.game_id = $1 ORDER BY lower(s.name)`, [gameId]),
    query(`SELECT id, user_id, name, started_at, ended_at FROM trips WHERE game_id = $1 AND status = 'ended'`, [gameId]),
  ]);
  const scores = computeGameScores(game, catches);
  for (const c of catches) {
    c.breakdown = scores.breakdown[c.id] || null;
    c.points = scores.perCatch[c.id] || 0;
  }
  const rate = game.show_catch_rate ? computeCatchRate(trips, catches, game.min_trip_minutes) : {};

  const players = members.filter((m) => m.role !== 'viewer');
  const leaderboard = players.map((m) => {
    const p = scores.perPlayer[m.id] || { score: 0, total: 0, species: new Set(), biggest: null };
    return {
      user_id: m.id, score: p.score, total: p.total, species_count: p.species.size,
      biggest: p.biggest, rate: rate[m.id] ?? null,
    };
  }).sort((a, b) => b.score - a.score);
  let rank = 0;
  leaderboard.forEach((row, i) => {
    if (i === 0 || row.score !== leaderboard[i - 1].score) rank = i + 1;
    row.rank = rank;
  });

  // Catches can belong to someone who has left; include their profiles too.
  const extra = await profilesById(catches.map((c) => c.user_id).filter((id) => !members.some((m) => m.id === id)));
  const profiles = Object.fromEntries(members.map((m) => [m.id, m]));
  for (const [id, p] of Object.entries(extra)) profiles[id] = { ...p, role: null, game_name: null, left: true };

  return { catches, species, profiles, leaderboard };
}

router.get('/', async (req, res) => {
  const { game } = await requireMember(req.params.id, req.user.id);
  res.json(await loadBoard(game.id, game));
});

export default router;

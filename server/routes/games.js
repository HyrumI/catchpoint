import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db/pool.js';
import { GAME_COLS, requireMember, requireOwner } from '../lib/access.js';
import { deleteOrphanImages } from '../lib/images.js';
import { badRequest, bool, forbidden, HttpError, int, onUnique, optNum, str, uuid } from '../http.js';

const router = Router();

const GAME_LIST_SQL = `
  SELECT g.id, g.name, g.owner_id, (g.password_hash IS NOT NULL) AS has_password, (g.join_code IS NOT NULL) AS has_join_code,
         g.status, g.created_at, o.username AS owner_username,
         (SELECT COUNT(*) FROM game_members x WHERE x.game_id = g.id)::int AS members
    FROM games g JOIN profiles o ON o.id = g.owner_id`;

// Your games
router.get('/', async (req, res) => {
  const { rows } = await query(
    `${GAME_LIST_SQL} JOIN game_members m ON m.game_id = g.id AND m.user_id = $1 ORDER BY lower(g.name)`,
    [req.user.id],
  );
  res.json({ games: rows });
});

// Games you could join, filtered by name
router.get('/browse', async (req, res) => {
  const q = str(req.query.q, { max: 80 });
  const { rows } = await query(
    `${GAME_LIST_SQL}
      WHERE NOT EXISTS (SELECT 1 FROM game_members m WHERE m.game_id = g.id AND m.user_id = $1)
        AND g.name ILIKE '%' || $2 || '%'
      ORDER BY lower(g.name) LIMIT 100`,
    [req.user.id, q.replace(/[%_\\]/g, '\\$&')],
  );
  res.json({ games: rows });
});

router.post('/', async (req, res) => {
  const b = req.body;
  const name = str(b.name, { max: 80, required: true, label: 'Game name' });
  const password = str(b.password, { max: 40, nullable: true });
  const weightUnit = ['lb', 'kg'].includes(b.weight_unit) ? b.weight_unit : 'lb';
  const lengthUnit = ['in', 'cm'].includes(b.length_unit) ? b.length_unit : 'in';

  const game = await transaction(async (db) => {
    const { rows: [g] } = await db.query(
      `INSERT INTO games (name, owner_id, password_hash, join_code, first_catch_bonus, record_bonus, record_margin,
                          weight_required, weight_unit, length_required, length_unit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, name`,
      [name, req.user.id, password ? await bcrypt.hash(password, 10) : null, password,
        int(b.first_catch_bonus ?? 0, 'First-catch bonus', { min: 0 }), int(b.record_bonus ?? 0, 'Record bonus', { min: 0 }),
        optNum(b.record_margin, 'Record margin', { min: 0 }) ?? 0,
        b.weight_required === undefined ? true : bool(b.weight_required), weightUnit, bool(b.length_required), lengthUnit],
    ).catch(onUnique('That game name is already taken. Choose another.'));
    await db.query(`INSERT INTO game_members (game_id, user_id, role) VALUES ($1, $2, 'player')`, [g.id, req.user.id]);
    return g;
  });
  res.status(201).json({ game });
});

async function gameForJoin(id) {
  const { rows: [g] } = await query('SELECT id, name, password_hash, join_code FROM games WHERE id = $1', [uuid(id, 'Game not found.')]);
  if (!g) throw new HttpError(404, 'Game not found.');
  return g;
}
async function secretMatches(g, given) {
  if (!given) return false;
  if (g.join_code && given === g.join_code) return true;
  return !!(g.password_hash && (await bcrypt.compare(given, g.password_hash)));
}

// Join as a player. Passworded games need the password (or the join code).
router.post('/:id/join', async (req, res) => {
  const g = await gameForJoin(req.params.id);
  if (g.password_hash && !(await secretMatches(g, str(req.body.password, { max: 40 })))) {
    throw forbidden('Wrong password.');
  }
  await query(
    `INSERT INTO game_members (game_id, user_id, role) VALUES ($1, $2, 'player')
     ON CONFLICT (game_id, user_id) DO UPDATE SET role = 'player'`,
    [g.id, req.user.id],
  );
  res.json({ ok: true, id: g.id });
});

// Join read-only. Games with a join code (or password) need it.
router.post('/:id/view', async (req, res) => {
  const g = await gameForJoin(req.params.id);
  if ((g.join_code || g.password_hash) && !(await secretMatches(g, str(req.body.code, { max: 40 })))) {
    throw forbidden('That join code is not right.');
  }
  await query(`INSERT INTO game_members (game_id, user_id, role) VALUES ($1, $2, 'viewer') ON CONFLICT DO NOTHING`, [g.id, req.user.id]);
  res.json({ ok: true, id: g.id });
});

// Leave a game. Your catches stay until the owner removes them.
router.delete('/:id/membership', async (req, res) => {
  const { isOwner, game } = await requireMember(req.params.id, req.user.id);
  if (isOwner) throw badRequest('Owners can’t leave their own game.');
  await query('DELETE FROM game_members WHERE game_id = $1 AND user_id = $2', [game.id, req.user.id]);
  res.json({ ok: true });
});

// The game, your role, and what the header needs
router.get('/:id', async (req, res) => {
  const { game, role, isOwner } = await requireMember(req.params.id, req.user.id);
  const [{ rows: [owner] }, { rows: [me] }, { rows: [pending] }] = await Promise.all([
    query('SELECT username FROM profiles WHERE id = $1', [game.owner_id]),
    query(`SELECT display_name, CASE WHEN background_image_id IS NULL THEN NULL ELSE '/api/images/' || background_image_id END AS background_url
             FROM game_members WHERE game_id = $1 AND user_id = $2`, [game.id, req.user.id]),
    query(`SELECT (SELECT COUNT(*) FROM species WHERE game_id = $1 AND status = 'pending')
                + (SELECT COUNT(*) FROM species_requests WHERE game_id = $1 AND status = 'pending') AS n`, [game.id]),
  ]);
  if (!isOwner && !game.code_visible_to_members) game.join_code = null;
  res.json({
    game, role, isOwner, isViewer: role === 'viewer',
    owner_username: owner?.username,
    me: { display_name: me.display_name, background_url: me.background_url },
    pending_decisions: isOwner ? Number(pending.n) : 0,
  });
});

// Owner settings. Only the fields sent are changed.
const SETTINGS = {
  status: (v) => { if (!['active', 'paused', 'ended'].includes(v)) throw badRequest('Bad status.'); return v; },
  weight_required: bool, length_required: bool,
  weight_unit: (v) => { if (!['lb', 'kg'].includes(v)) throw badRequest('Bad weight unit.'); return v; },
  length_unit: (v) => { if (!['in', 'cm'].includes(v)) throw badRequest('Bad length unit.'); return v; },
  show_species_count: bool, show_total_catches: bool, show_biggest_fish: bool, show_catch_rate: bool,
  min_trip_minutes: (v) => Math.max(0, int(v || 0, 'Minimum trip length')),
  join_code: (v) => str(v, { max: 20, nullable: true }),
  code_visible_to_members: bool,
  first_catch_enabled: bool, first_catch_bonus: (v) => int(v, 'First-catch bonus'),
  record_enabled: bool, record_bonus: (v) => int(v, 'Record bonus'),
  record_margin: (v) => optNum(v, 'Record margin', { min: 0 }) ?? 0,
  big_fish_enabled: bool, big_fish_bonus: (v) => int(v, 'Big fish bonus'),
  big_fish_threshold: (v) => optNum(v, 'Big fish threshold', { min: 0 }),
};

router.patch('/:id', async (req, res) => {
  const { game } = await requireOwner(req.params.id, req.user.id);
  const cols = [], vals = [game.id];
  for (const [key, parse] of Object.entries(SETTINGS)) {
    if (key in req.body) { vals.push(parse(req.body[key])); cols.push(`${key} = $${vals.length}`); }
  }
  if (!cols.length) return res.json({ game });
  const { rows: [updated] } = await query(`UPDATE games g SET ${cols.join(', ')} WHERE g.id = $1 RETURNING ${GAME_COLS}`, vals);
  res.json({ game: updated });
});

// Delete the game and everything in it. The client must send the exact name.
router.delete('/:id', async (req, res) => {
  const { game } = await requireOwner(req.params.id, req.user.id);
  if (req.body?.confirm !== game.name) throw badRequest('Type the game name exactly to delete it.');
  await query('DELETE FROM games WHERE id = $1', [game.id]);
  await deleteOrphanImages();
  res.json({ ok: true });
});

export default router;

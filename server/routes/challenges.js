// Challenges: any player can challenge someone else's approved catch once.
// While open, the catch is 'challenged' (scores 0) and every player votes keep
// or remove. It resolves by itself once a majority of players agree (or all
// have voted; a tie keeps the catch). The game owner can decide at any time.
import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { requireCatch, requirePlayer } from '../lib/access.js';
import { notifyChallengeOpened, notifyChallengeResolved } from '../lib/push.js';
import { badRequest, conflict, forbidden, notFound, uuid } from '../http.js';

const router = Router();

router.post('/catches/:cid/challenge', async (req, res) => {
  const { catch: c, isViewer } = await requireCatch(req.params.cid, req.user.id);
  if (isViewer) throw forbidden('Viewers can’t challenge catches.');
  if (c.user_id === req.user.id) throw badRequest('You can’t challenge your own catch.');
  if (c.status !== 'approved') throw badRequest('Only approved catches can be challenged.');
  const ch = await transaction(async (db) => {
    const { rows: [row] } = await db.query(
      'INSERT INTO challenges (catch_id, opened_by) VALUES ($1, $2) RETURNING id, catch_id, opened_by',
      [c.id, req.user.id],
    ).catch((err) => { if (err.code === '23505') throw conflict('This catch has already been challenged.'); throw err; });
    await db.query(`UPDATE catches SET status = 'challenged' WHERE id = $1`, [c.id]);
    return row;
  });
  notifyChallengeOpened(ch);
  res.status(201).json({ id: ch.id });
});

async function loadChallenge(db, id) {
  const { rows: [ch] } = await db.query(
    `SELECT ch.id, ch.catch_id, ch.status, c.game_id FROM challenges ch JOIN catches c ON c.id = ch.catch_id
      WHERE ch.id = $1 FOR UPDATE OF ch`, [uuid(id, 'Challenge not found.')]);
  if (!ch) throw notFound('Challenge not found.');
  return ch;
}

async function resolve(db, ch, result, by) {
  await db.query(`UPDATE challenges SET status = 'resolved', result = $2, resolved_by = $3, resolved_at = now() WHERE id = $1`,
    [ch.id, result, by]);
  await db.query('UPDATE catches SET status = $2 WHERE id = $1', [ch.catch_id, result === 'keep' ? 'approved' : 'rejected']);
  return { id: ch.id, catch_id: ch.catch_id, result };
}

// The vote rule, exported for tests.
export function voteOutcome({ voters, keep, remove }) {
  if (remove * 2 > voters) return 'remove';
  if (keep * 2 > voters) return 'keep';
  if (keep + remove >= voters) return remove > keep ? 'remove' : 'keep';
  return null;
}

router.post('/challenges/:id/vote', async (req, res) => {
  const vote = req.body?.vote;
  if (vote !== 'keep' && vote !== 'remove') throw badRequest('Vote keep or remove.');
  const resolved = await transaction(async (db) => {
    const ch = await loadChallenge(db, req.params.id);
    await requirePlayer(ch.game_id, req.user.id);
    if (ch.status !== 'open') throw badRequest('This challenge is closed.');
    await db.query(
      `INSERT INTO challenge_votes (challenge_id, user_id, vote) VALUES ($1, $2, $3)
       ON CONFLICT (challenge_id, user_id) DO UPDATE SET vote = EXCLUDED.vote, created_at = now()`,
      [ch.id, req.user.id, vote]);
    const { rows: [t] } = await db.query(
      `SELECT (SELECT COUNT(*) FROM game_members WHERE game_id = $2 AND role <> 'viewer')::int AS voters,
              COUNT(*) FILTER (WHERE v.vote = 'keep')::int AS keep,
              COUNT(*) FILTER (WHERE v.vote = 'remove')::int AS remove
         FROM challenge_votes v WHERE v.challenge_id = $1`, [ch.id, ch.game_id]);
    const outcome = voteOutcome(t);
    return outcome ? resolve(db, ch, outcome, 'vote') : null;
  });
  if (resolved) notifyChallengeResolved(resolved);
  res.json({ ok: true, resolved: resolved?.result ?? null });
});

router.post('/challenges/:id/decide', async (req, res) => {
  const result = req.body?.result;
  if (result !== 'keep' && result !== 'remove') throw badRequest('Decide keep or remove.');
  const resolved = await transaction(async (db) => {
    const ch = await loadChallenge(db, req.params.id);
    const { rows: [g] } = await db.query('SELECT owner_id FROM games WHERE id = $1', [ch.game_id]);
    if (g.owner_id !== req.user.id) throw forbidden('Only the game owner can decide a challenge.');
    if (ch.status !== 'open') throw badRequest('This challenge is closed.');
    return resolve(db, ch, result, 'owner');
  });
  notifyChallengeResolved(resolved);
  res.json({ ok: true });
});

export default router;

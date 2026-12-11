// Web Push notifications. Replaces the old Cloudflare push Worker: instead of
// database webhooks, the API calls these functions right after the action.
// Needs VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY in .env (`npm run vapid` makes a pair).
import * as webpush from 'web-push';
import { query } from '../db/pool.js';
import { computeGameScores, loadScoringCatches, ranksByScore } from './scoring.js';
import { GAME_COLS } from './access.js';

const enabled = !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
if (enabled) {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
}
export const pushEnabled = () => enabled;
export const vapidPublicKey = () => process.env.VAPID_PUBLIC_KEY || null;

export const PREF_KEYS = ['challenged', 'vote_needed', 'records', 'new_catch', 'owner_review', 'my_submissions', 'lead_loss'];

async function notifyUsers(userIds, prefKey, payload) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!enabled || !ids.length || !PREF_KEYS.includes(prefKey)) return;
  // No prefs row yet counts as "on" (the defaults).
  const { rows: subs } = await query(
    `SELECT s.endpoint, s.p256dh, s.auth
       FROM push_subscriptions s LEFT JOIN notification_prefs n ON n.user_id = s.user_id
      WHERE s.user_id = ANY($1::uuid[]) AND COALESCE(n.${prefKey}, true)`,
    [ids],
  );
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload), { TTL: 86400 });
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [s.endpoint]);
      } else {
        console.warn('push failed:', err.statusCode || err.message);
      }
    }
  }
}

// Fire-and-forget: a failed notification must never fail the request.
const later = (fn) => (...args) => { if (enabled) fn(...args).catch((e) => console.warn('notify error:', e.message)); };

async function game(gameId) {
  const { rows: [g] } = await query(`SELECT ${GAME_COLS} FROM games g WHERE g.id = $1`, [gameId]);
  return g;
}
async function players(gameId) {
  const { rows } = await query(`SELECT user_id FROM game_members WHERE game_id = $1 AND role <> 'viewer'`, [gameId]);
  return rows.map((r) => r.user_id);
}
async function nameOf(userId) {
  const { rows: [p] } = await query('SELECT display_name, username FROM profiles WHERE id = $1', [userId]);
  return p ? p.display_name || p.username : 'Someone';
}
async function catchInfo(catchId) {
  const { rows: [c] } = await query(
    `SELECT c.id, c.user_id, c.game_id, s.name AS species_name FROM catches c
       LEFT JOIN species s ON s.id = c.species_id WHERE c.id = $1`, [catchId]);
  return c;
}

export const notifyChallengeOpened = later(async (challenge) => {
  const c = await catchInfo(challenge.catch_id); if (!c) return;
  const g = await game(c.game_id);
  const sp = c.species_name || 'catch';
  const url = `/game/${c.game_id}?catch=${c.id}`;
  if (c.user_id !== challenge.opened_by) {
    await notifyUsers([c.user_id], 'challenged', {
      title: 'Your catch was challenged', body: `Your ${sp} in ${g.name} is under challenge.`, url, tag: `ch-${challenge.id}` });
  }
  const voters = (await players(c.game_id)).filter((u) => u !== challenge.opened_by && u !== c.user_id);
  await notifyUsers(voters, 'vote_needed', {
    title: 'A challenge needs your vote', body: `A ${sp} in ${g.name} was challenged — cast your vote.`, url, tag: `ch-${challenge.id}` });
});

export const notifyChallengeResolved = later(async (challenge) => {
  const c = await catchInfo(challenge.catch_id); if (!c) return;
  const g = await game(c.game_id);
  const kept = challenge.result === 'keep';
  await notifyUsers([c.user_id], 'my_submissions', {
    title: kept ? 'Challenge resolved: kept' : 'Challenge resolved: removed',
    body: `Your ${c.species_name || 'catch'} in ${g.name} was ${kept ? 'kept' : 'removed'}.`,
    url: `/game/${c.game_id}?catch=${c.id}`, tag: `chr-${challenge.id}` });
});

// New catch: tell the group, announce a new record, and tell anyone who dropped a rank.
export const notifyNewCatch = later(async (catchId) => {
  const c = await catchInfo(catchId); if (!c) return;
  const g = await game(c.game_id);
  const all = await loadScoringCatches(c.game_id);
  const without = all.filter((x) => x.id !== catchId);
  const after = computeGameScores(g, all);
  const before = computeGameScores(g, without);
  const members = (await players(c.game_id)).filter((u) => u !== c.user_id);
  const who = await nameOf(c.user_id);
  const sp = c.species_name || 'fish';
  const url = `/game/${c.game_id}`;

  await notifyUsers(members, 'new_catch', { title: `New catch in ${g.name}`, body: `${who} logged a ${sp}.`, url, tag: `catch-${catchId}` });

  if (after.breakdown[catchId]?.isCurrentRecord) {
    const row = all.find((x) => x.id === catchId);
    await notifyUsers(members, 'records', {
      title: `New record in ${g.name}`, body: `${who} set a new ${sp} record: ${row.weight} ${g.weight_unit}.`, url, tag: `rec-${row.species?.id}` });
  }

  const rBefore = ranksByScore(before);
  const rAfter = ranksByScore(after);
  for (const u of Object.keys(rAfter)) {
    if (u !== c.user_id && rBefore[u] != null && rAfter[u] > rBefore[u]) {
      await notifyUsers([u], 'lead_loss', {
        title: `You slipped to #${rAfter[u]}`, body: `${who} passed you in ${g.name}. You're now #${rAfter[u]}.`, url, tag: `rank-${g.id}` });
    }
  }
});

export const notifyOwnerReview = later(async (gameId, actorId, title, body) => {
  const g = await game(gameId);
  if (!g || g.owner_id === actorId) return;
  await notifyUsers([g.owner_id], 'owner_review', { title, body: body.replace('{game}', g.name), url: `/game/${gameId}`, tag: `review-${gameId}` });
});

export const notifySubmissionDecision = later(async (gameId, userId, title, body) => {
  if (!userId) return;
  const g = await game(gameId);
  await notifyUsers([userId], 'my_submissions', { title, body: body.replace('{game}', g.name), url: `/game/${gameId}`, tag: `dec-${gameId}` });
});

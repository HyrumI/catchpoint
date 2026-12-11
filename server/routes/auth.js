import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db/pool.js';
import { createSession, destroyOtherSessions, destroySession, requireUser, PROFILE_COLS } from '../auth.js';
import { badRequest, conflict, HttpError, str } from '../http.js';
import { upload, fileOf, saveImage } from '../lib/images.js';
import { PREF_KEYS, pushEnabled, vapidPublicKey } from '../lib/push.js';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const avatarUpload = upload.fields([{ name: 'avatar', maxCount: 1 }]);

async function profile(id) {
  const { rows: [p] } = await query(`SELECT ${PROFILE_COLS}, u.email FROM profiles p JOIN users u ON u.id = p.id WHERE p.id = $1`, [id]);
  return p;
}

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) throw badRequest('Password must be at least 6 characters.');
  return pw;
}

const uniqueErr = (err) => {
  if (err.code !== '23505') throw err;
  if (err.constraint === 'users_email_key') throw conflict('An account with that email already exists.');
  throw conflict('That username is already taken. Pick another and submit again.');
};

router.post('/signup', avatarUpload, async (req, res) => {
  const name = str(req.body.name, { max: 60, required: true, label: 'Full name' });
  const username = str(req.body.username, { max: 40, required: true, label: 'Username' });
  const email = str(req.body.email, { max: 200, required: true, label: 'Email' }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address.');
  const hash = await bcrypt.hash(checkPassword(req.body.password), 10);

  const id = await transaction(async (db) => {
    const { rows: [u] } = await db.query('INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id', [email, hash])
      .catch(uniqueErr);
    const avatar = fileOf(req, 'avatar') ? await saveImage(db, fileOf(req, 'avatar'), u.id) : null;
    await db.query('INSERT INTO profiles (id, username, display_name, avatar_image_id) VALUES ($1, $2, $3, $4)',
      [u.id, username, name, avatar]).catch(uniqueErr);
    await db.query('INSERT INTO notification_prefs (user_id) VALUES ($1)', [u.id]);
    return u.id;
  });
  await createSession(res, id);
  res.status(201).json({ user: await profile(id) });
});

router.post('/login', async (req, res) => {
  const email = str(req.body.email, { max: 200 }).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const { rows: [u] } = await query('SELECT id, password_hash FROM users WHERE lower(email) = $1', [email]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) throw new HttpError(401, 'Invalid email or password.');
  await createSession(res, u.id);
  res.json({ user: await profile(u.id) });
});

router.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => res.json({ user: req.user ?? null }));

// Edit profile: display name, username, avatar, optional new password.
router.patch('/me', requireUser, avatarUpload, async (req, res) => {
  const name = str(req.body.name, { max: 60, required: true, label: 'Name' });
  const username = str(req.body.username, { max: 40, required: true, label: 'Username' });
  const newPw = req.body.password ? checkPassword(req.body.password) : null;

  await transaction(async (db) => {
    const avatar = fileOf(req, 'avatar') ? await saveImage(db, fileOf(req, 'avatar'), req.user.id) : null;
    await db.query(
      `UPDATE profiles SET display_name = $2, username = $3, avatar_image_id = COALESCE($4, avatar_image_id) WHERE id = $1`,
      [req.user.id, name, username, avatar],
    ).catch(uniqueErr);
    if (newPw) await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, await bcrypt.hash(newPw, 10)]);
  });
  if (newPw) await destroyOtherSessions(req, req.user.id);
  res.json({ user: await profile(req.user.id) });
});

// ---- Push notification settings ----
router.get('/notifications', requireUser, async (req, res) => {
  await query('INSERT INTO notification_prefs (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [req.user.id]);
  const { rows: [prefs] } = await query(`SELECT ${PREF_KEYS.join(', ')} FROM notification_prefs WHERE user_id = $1`, [req.user.id]);
  res.json({ prefs, enabled: pushEnabled(), vapidPublicKey: vapidPublicKey() });
});

router.patch('/notifications', requireUser, async (req, res) => {
  const [key, value] = Object.entries(req.body)[0] || [];
  if (!PREF_KEYS.includes(key) || typeof value !== 'boolean') throw badRequest('Unknown preference.');
  await query(`UPDATE notification_prefs SET ${key} = $2 WHERE user_id = $1`, [req.user.id, value]);
  res.json({ ok: true });
});

router.post('/push-subscriptions', requireUser, async (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !keys?.p256dh || !keys?.auth) {
    throw badRequest('Invalid push subscription.');
  }
  await query(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [endpoint, req.user.id, keys.p256dh, keys.auth],
  );
  res.json({ ok: true });
});

router.delete('/push-subscriptions', requireUser, async (req, res) => {
  await query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [String(req.body?.endpoint || ''), req.user.id]);
  res.json({ ok: true });
});

export default router;

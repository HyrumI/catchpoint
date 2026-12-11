import crypto from 'node:crypto';
import { query } from './db/pool.js';
import { HttpError } from './http.js';

export const COOKIE = 'cp_session';
const SESSION_DAYS = 60;

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

export async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hash(token), userId, expires]);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    expires,
  });
}

export async function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  res.clearCookie(COOKIE);
}

// Every other session of this user (used when the password changes).
export async function destroyOtherSessions(req, userId) {
  const token = req.cookies?.[COOKIE];
  await query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, token ? hash(token) : '']);
}

export const PROFILE_COLS = `p.id, p.username, p.display_name,
  CASE WHEN p.avatar_image_id IS NULL THEN NULL ELSE '/api/images/' || p.avatar_image_id END AS avatar_url`;

// Sets req.user to the logged-in profile { id, username, display_name, avatar_url, email }.
export async function loadUser(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    const { rows } = await query(
      `SELECT ${PROFILE_COLS}, u.email
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN profiles p ON p.id = u.id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hash(token)],
    );
    req.user = rows[0] ?? null;
  }
  next();
}

export function requireUser(req, _res, next) {
  if (!req.user) throw new HttpError(401, 'Please log in.');
  next();
}

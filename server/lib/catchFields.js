import { badRequest } from '../http.js';

// Unit conversion (same rounding as the old app: 4 decimals).
export function convertWeight(val, fromUnit, toUnit) {
  let lb;
  if (fromUnit === 'kg') lb = val * 2.2046226;
  else if (fromUnit === 'oz') lb = val / 16;
  else lb = val;
  const out = toUnit === 'kg' ? lb / 2.2046226 : lb;
  return Math.round(out * 10000) / 10000;
}
export function convertLength(val, fromUnit, toUnit) {
  const inches = fromUnit === 'cm' ? val / 2.54 : val;
  const out = toUnit === 'cm' ? inches * 2.54 : inches;
  return Math.round(out * 10000) / 10000;
}

function num(raw, label) {
  const s = raw == null ? '' : String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw badRequest(`${label} must be a number.`);
  return n;
}

// Weight/length in the game's units, checking the game's required fields.
export function measurements(body, game) {
  const w = num(body.weight, 'Weight');
  const l = num(body.length, 'Length');
  if (game.weight_required && w === null) throw badRequest('Weight is required.');
  if (game.length_required && l === null) throw badRequest('Length is required.');
  return {
    weight: w === null ? null : convertWeight(w, body.weight_unit || game.weight_unit, game.weight_unit),
    length: l === null ? null : convertLength(l, body.length_unit || game.length_unit, game.length_unit),
  };
}

// A hand-entered catch time (must not be in the future).
export function parseCatchTime(raw) {
  const t = new Date(raw);
  if (Number.isNaN(t.getTime())) throw badRequest('Invalid catch time.');
  if (t > new Date(Date.now() + 60_000)) throw badRequest('Catch time cannot be in the future.');
  return t;
}

// species_id = an existing species, or species_id='__other__' + other_name to
// suggest a new one (created as pending, 0 points). Returns { id, pending }.
export async function resolveSpecies(db, gameId, body, userId) {
  if (body.species_id && body.species_id !== '__other__') {
    const { rows: [s] } = await db.query('SELECT id, status FROM species WHERE id = $1 AND game_id = $2',
      [String(body.species_id), gameId]).catch(() => ({ rows: [] }));
    if (!s) throw badRequest('Pick a species.');
    return { id: s.id, pending: s.status === 'pending' };
  }
  if (body.species_id !== '__other__') throw badRequest('Pick a species.');
  const name = String(body.other_name || '').trim().slice(0, 60);
  if (!name) throw badRequest('Type the species name.');

  const { rows: [existing] } = await db.query('SELECT id, status FROM species WHERE game_id = $1 AND lower(name) = lower($2)', [gameId, name]);
  if (existing) {
    if (existing.status === 'active' || existing.status === 'pending') return { id: existing.id, pending: existing.status === 'pending' };
    throw badRequest(`"${name}" was ${existing.status} by the owner and can't be used.`);
  }
  const { rows: [created] } = await db.query(
    `INSERT INTO species (game_id, name, points, status, suggested_by) VALUES ($1, $2, 0, 'pending', $3) RETURNING id`,
    [gameId, name, userId]);
  return { id: created.id, pending: true, created: true, name };
}

// The CatchPoint scoring engine, moved from the browser (game.js) to the server.
// It is a pure function of the game's rules and its catches, so totals are
// never stored and can't drift out of sync with edits, deletes or challenges.
import { query } from '../db/pool.js';

function effectivePoints(sp) {
  return sp && sp.status === 'active' ? Number(sp.points) || 0 : 0;
}

// Returns:
//   perCatch:  { catchId -> total points }
//   breakdown: { catchId -> { base, firstCatch, record, bigFish, isCurrentRecord } }
//   perPlayer: { userId -> { score, total, species:Set, biggest:{weight,species,id} } }
//
// Rules (per active species, approved catches only, in caught_at order):
//   - every catch earns the species' points
//   - the earliest non-manual catch earns the first-catch bonus
//   - the first weighed non-manual catch sets the record (no bonus); a later one
//     that beats it by at least record_margin earns the record bonus
//   - big fish: weight >= threshold (species override, else game default)
//   - manual-time catches earn base points only
export function computeGameScores(game, catches) {
  const margin = Number(game.record_margin) || 0;
  const firstBonus = game.first_catch_enabled === false ? 0 : Number(game.first_catch_bonus) || 0;
  const recordBonus = game.record_enabled === false ? 0 : Number(game.record_bonus) || 0;
  const bigEnabled = game.big_fish_enabled === true;
  const bigBonus = Number(game.big_fish_bonus) || 0;
  const bigDefault = game.big_fish_threshold != null ? Number(game.big_fish_threshold) : null;

  const perCatch = {};
  const breakdown = {};

  const bySpecies = {};
  for (const c of catches) {
    const sp = c.species || {};
    if (sp.status === 'active' && c.status === 'approved') (bySpecies[sp.id] ||= []).push(c);
  }
  for (const sid in bySpecies) {
    const list = bySpecies[sid].slice().sort((a, b) =>
      (new Date(a.caught_at) - new Date(b.caught_at)) || (a.id < b.id ? -1 : 1));
    for (const c of list) {
      const base = effectivePoints(c.species);
      breakdown[c.id] = { base, firstCatch: 0, record: 0, bigFish: 0 };
      perCatch[c.id] = base;
    }
    let record = null;
    let firstAssigned = false;
    let currentRecordId = null;
    for (const c of list.filter((x) => !x.time_manual)) {
      let fc = 0, rec = 0, big = 0;
      if (!firstAssigned) { fc = firstBonus; firstAssigned = true; }
      if (c.weight != null) {
        const w = Number(c.weight);
        if (record === null) record = w;
        else if (w >= record + margin) { rec = recordBonus; record = w; currentRecordId = c.id; }
        if (bigEnabled && bigBonus) {
          const thr = c.species.big_fish_threshold != null ? Number(c.species.big_fish_threshold) : bigDefault;
          if (thr != null && w >= thr) big = bigBonus;
        }
      }
      Object.assign(breakdown[c.id], { firstCatch: fc, record: rec, bigFish: big });
      perCatch[c.id] = breakdown[c.id].base + fc + rec + big;
    }
    if (currentRecordId) breakdown[currentRecordId].isCurrentRecord = true;
  }

  const perPlayer = {};
  for (const c of catches) {
    if (!c.species) continue;                       // orphaned: unscored until reassigned
    const sp = c.species;
    if (c.status && c.status !== 'approved') continue;
    if (sp.status === 'rejected') continue;
    const p = (perPlayer[c.user_id] ||= { score: 0, total: 0, species: new Set(), biggest: null });
    p.score += perCatch[c.id] || 0;
    p.total += 1;
    if (sp.status === 'active') p.species.add(sp.id);
    if (c.weight != null && (p.biggest === null || Number(c.weight) > Number(p.biggest.weight))) {
      p.biggest = { weight: c.weight, species: sp.name, id: c.id };
    }
  }
  return { perCatch, breakdown, perPlayer };
}

// Catches per hour over trips at least min_trip_minutes long (anti-banking).
export function computeCatchRate(trips, catches, minMinutes) {
  const min = Number(minMinutes) || 0;
  const qualTripUser = {};
  const hoursByUser = {};
  for (const t of trips) {
    if (!t.started_at || !t.ended_at) continue;
    const mins = (new Date(t.ended_at) - new Date(t.started_at)) / 60000;
    if (!(mins >= min) || mins <= 0) continue;
    qualTripUser[t.id] = t.user_id;
    hoursByUser[t.user_id] = (hoursByUser[t.user_id] || 0) + mins / 60;
  }
  const catchesByUser = {};
  for (const c of catches) {
    if (!c.trip_id || !(c.trip_id in qualTripUser)) continue;
    if (c.status && c.status !== 'approved') continue;
    catchesByUser[c.user_id] = (catchesByUser[c.user_id] || 0) + 1;
  }
  const rate = {};
  for (const u in hoursByUser) if (hoursByUser[u] > 0) rate[u] = (catchesByUser[u] || 0) / hoursByUser[u];
  return rate;
}

// The lightweight rows the engine needs for one game.
export async function loadScoringCatches(gameId, db = { query }) {
  const { rows } = await db.query(
    `SELECT c.id, c.user_id, c.weight, c.caught_at, c.time_manual, c.status, c.trip_id,
            CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object(
              'id', s.id, 'name', s.name, 'status', s.status, 'points', s.points,
              'big_fish_threshold', s.big_fish_threshold) END AS species
       FROM catches c LEFT JOIN species s ON s.id = c.species_id
      WHERE c.game_id = $1`,
    [gameId],
  );
  return rows;
}

export async function scoreGame(game) {
  const catches = await loadScoringCatches(game.id);
  return { catches, scores: computeGameScores(game, catches) };
}

// Player ranks (1 = best) by score.
export function ranksByScore(scores) {
  const arr = Object.entries(scores.perPlayer).map(([uid, p]) => ({ uid, score: p.score }));
  arr.sort((a, b) => b.score - a.score || (a.uid < b.uid ? -1 : 1));
  return Object.fromEntries(arr.map((x, i) => [x.uid, i + 1]));
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGameScores, computeCatchRate } from '../lib/scoring.js';
import { voteOutcome } from '../routes/challenges.js';

const game = { first_catch_bonus: 5, record_bonus: 10, record_margin: 0.5, big_fish_enabled: true, big_fish_bonus: 3, big_fish_threshold: 4 };
const trout = { id: 's1', name: 'Trout', status: 'active', points: 10, big_fish_threshold: null };
const at = (h) => new Date(Date.UTC(2026, 5, 1, h)).toISOString();
const c = (id, user, weight, h, extra = {}) => ({ id, user_id: user, weight, caught_at: at(h), time_manual: false, status: 'approved', species: trout, ...extra });

test('first catch, record and big fish bonuses follow the old rules', () => {
  const s = computeGameScores(game, [c('a', 'u1', 2, 1), c('b', 'u2', 2.4, 2), c('c', 'u2', 2.6, 3), c('d', 'u1', 4.2, 4)]);
  assert.deepEqual(s.breakdown.a, { base: 10, firstCatch: 5, record: 0, bigFish: 0 });   // first weighed fish sets the record, no bonus
  assert.equal(s.perCatch.b, 10);                                                       // +0.4 is under the 0.5 margin
  assert.equal(s.perCatch.c, 20);                                                       // beats 2 by 0.6: record bonus
  assert.equal(s.perCatch.d, 23);                                                       // record + big fish
  assert.equal(s.breakdown.d.isCurrentRecord, true);
  assert.equal(s.breakdown.c.isCurrentRecord, undefined);                              // now a "previous record"
  assert.equal(s.perPlayer.u1.score, 38);
  assert.equal(s.perPlayer.u2.score, 30);
});

test('manual-time catches earn base points only; challenged and rejected score nothing', () => {
  const s = computeGameScores(game, [
    c('m', 'u1', 9, 0, { time_manual: true }), c('a', 'u2', 1, 1), c('x', 'u1', 9, 2, { status: 'challenged' }),
    c('y', 'u1', 9, 3, { status: 'rejected' }),
  ]);
  assert.equal(s.perCatch.m, 10);
  assert.equal(s.breakdown.a.firstCatch, 5);
  assert.equal(s.perPlayer.u1.score, 10);
  assert.equal(s.perPlayer.u1.total, 1);
});

test('pending, retired and orphaned catches score 0', () => {
  const s = computeGameScores(game, [
    c('p', 'u1', 1, 1, { species: { ...trout, id: 's2', status: 'pending' } }),
    c('o', 'u1', 1, 2, { species: null }),
  ]);
  assert.equal(s.perPlayer.u1.score, 0);
  assert.equal(s.perPlayer.u1.total, 1);    // the pending one counts as a catch, the orphan doesn't
});

test('catch rate counts only trips long enough', () => {
  const trips = [
    { id: 't1', user_id: 'u1', started_at: at(0), ended_at: at(2) },
    { id: 't2', user_id: 'u2', started_at: at(0), ended_at: new Date(Date.UTC(2026, 5, 1, 0, 10)).toISOString() },
  ];
  const r = computeCatchRate(trips, [{ trip_id: 't1', user_id: 'u1', status: 'approved' }, { trip_id: 't2', user_id: 'u2', status: 'approved' }], 30);
  assert.deepEqual(r, { u1: 0.5 });
});

test('vote rule: majority of players, else a full vote with ties kept', () => {
  assert.equal(voteOutcome({ voters: 4, keep: 1, remove: 1 }), null);
  assert.equal(voteOutcome({ voters: 4, keep: 0, remove: 3 }), 'remove');
  assert.equal(voteOutcome({ voters: 4, keep: 2, remove: 2 }), 'keep');
  assert.equal(voteOutcome({ voters: 3, keep: 2, remove: 0 }), 'keep');
});

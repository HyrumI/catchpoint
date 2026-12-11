import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, startServer, client, signup, form, PNG, pool } from './helpers.js';

let srv, owner, sam, jo, gid;
const catchForm = (f) => form({ weight_unit: 'lb', length_unit: 'in', ...f }, { photo: PNG });

before(async () => {
  await resetDb();
  srv = await startServer();
  owner = await signup(srv.base, 'owner');
  sam = await signup(srv.base, 'sam');
  jo = await signup(srv.base, 'jo');
});
after(async () => { await srv.close(); await pool.end(); });

test('auth: login, me, wrong password, duplicate username', async () => {
  const anon = client(srv.base);
  assert.equal((await anon.get('/games')).status, 401);
  assert.equal((await anon.post('/auth/login', { email: 'sam@test.dev', password: 'nope' })).status, 401);
  const r = await anon.post('/auth/login', { email: 'SAM@test.dev', password: 'secret123' });
  assert.equal(r.status, 200);
  assert.equal((await anon.get('/auth/me')).data.user.username, 'sam');
  const dup = await client(srv.base).post('/auth/signup', form({ name: 'X', username: 'Sam', email: 'x@test.dev', password: 'secret123' }));
  assert.equal(dup.status, 409);
});

test('games: create, browse, join with password, view with code', async () => {
  const r = await owner.post('/games', { name: 'Lake Wars', password: 'trout', first_catch_bonus: 5, record_bonus: 10, record_margin: 0.5 });
  assert.equal(r.status, 201);
  gid = r.data.game.id;
  assert.equal((await sam.post('/games', { name: 'lake wars' })).status, 409);

  const found = await sam.get('/games/browse?q=lake');
  assert.equal(found.data.games[0].has_password, true);
  assert.equal((await sam.get(`/games/${gid}`)).status, 404);              // not a member yet
  assert.equal((await sam.post(`/games/${gid}/join`, { password: 'bass' })).status, 403);
  assert.equal((await sam.post(`/games/${gid}/join`, { password: 'trout' })).status, 200);
  assert.equal((await jo.post(`/games/${gid}/view`, { code: 'trout' })).status, 200);

  const g = await sam.get(`/games/${gid}`);
  assert.equal(g.data.role, 'player');
  assert.equal(g.data.game.join_code, null);                               // hidden from members by default
  assert.equal((await jo.get(`/games/${gid}`)).data.isViewer, true);
  assert.equal((await owner.get(`/games/${gid}`)).data.game.join_code, 'trout');
});

let sid, zeroSid;
test('species: owner adds, players can’t', async () => {
  const r = await owner.post(`/games/${gid}/species`, form({ name: 'Rainbow Trout', points: 10, catalog_key: 'rainbow-trout' }));
  assert.equal(r.status, 201);
  sid = r.data.id;
  zeroSid = (await owner.post(`/games/${gid}/species`, form({ name: 'Chub', points: 0 }))).data.id;
  assert.equal((await owner.post(`/games/${gid}/species`, form({ name: 'rainbow trout' }))).status, 409);
  assert.equal((await sam.post(`/games/${gid}/species`, form({ name: 'Pike' }))).status, 403);
});

let firstCatch, bigCatch;
test('catches: submit with photo, units converted, scores on the board', async () => {
  assert.equal((await sam.post(`/games/${gid}/catches`, form({ species_id: sid, weight: 2 }))).status, 400); // no photo
  assert.equal((await jo.post(`/games/${gid}/catches`, catchForm({ species_id: sid, weight: 2 }))).status, 403); // viewer
  let r = await sam.post(`/games/${gid}/catches`, catchForm({ species_id: sid, weight: 32, weight_unit: 'oz', bait: 'Worm' }));
  assert.equal(r.status, 201);
  firstCatch = r.data.id;
  r = await owner.post(`/games/${gid}/catches`, catchForm({ species_id: sid, weight: 3 }));
  bigCatch = r.data.id;

  const board = (await owner.get(`/games/${gid}/board`)).data;
  const a = board.catches.find((c) => c.id === firstCatch);
  assert.equal(a.weight, 2);                                // 32 oz -> 2 lb
  assert.equal(a.points, 15);                               // 10 + first catch
  assert.equal(board.catches.find((c) => c.id === bigCatch).points, 20);  // 10 + record (beat by 1)
  assert.deepEqual(board.leaderboard.map((l) => [board.profiles[l.user_id].username, l.score, l.rank]), [['owner', 20, 1], ['sam', 15, 2]]);
  assert.equal(board.leaderboard.length, 2);                // the viewer isn't on it
  assert.match(a.photos[0].url, /^\/api\/images\//);

  const img = await fetch(srv.base.replace('/api', '') + a.photos[0].url, { headers: {} });
  assert.equal(img.status, 401);                            // photos need a login
  assert.deepEqual((await sam.get(`/games/${gid}/catches/suggestions`)).data.baits, ['Worm']);
});

test('catches: "Other" species becomes a pending suggestion the owner can approve', async () => {
  const r = await sam.post(`/games/${gid}/catches`, catchForm({ species_id: '__other__', other_name: 'Tiger Muskie', weight: 8 }));
  assert.equal(r.data.pending, true);
  const review = (await owner.get(`/games/${gid}/review`)).data;
  assert.equal(review.pending[0].name, 'Tiger Muskie');
  assert.equal((await owner.get(`/games/${gid}`)).data.pending_decisions, 1);
  let board = (await sam.get(`/games/${gid}/board`)).data;
  assert.equal(board.catches.find((c) => c.id === r.data.id).points, 0);
  await owner.post(`/species/${review.pending[0].id}/decision`, { decision: 'approve', name: 'Tiger Muskie', points: 25 });
  board = (await sam.get(`/games/${gid}/board`)).data;
  assert.equal(board.catches.find((c) => c.id === r.data.id).points, 25 + 5);  // first of its species
  await owner.del(`/catches/${r.data.id}`);
});

test('valuation requests and appeals go to the owner once', async () => {
  assert.equal((await sam.post(`/species/${zeroSid}/valuation`)).status, 201);
  assert.equal((await sam.post(`/species/${zeroSid}/valuation`)).status, 409);
  const req = (await owner.get(`/games/${gid}/review`)).data.requests[0];
  await owner.post(`/species-requests/${req.id}`, { decision: 'approve', points: 3 });
  const board = (await sam.get(`/games/${gid}/board`)).data;
  assert.equal(board.species.find((s) => s.id === zeroSid).points, 3);

  const pend = await sam.post(`/games/${gid}/catches`, catchForm({ species_id: '__other__', other_name: 'Goby', weight: 1 }));
  const goby = (await owner.get(`/games/${gid}/review`)).data.pending[0].id;
  await owner.post(`/species/${goby}/decision`, { decision: 'reject' });
  assert.equal((await sam.post(`/species/${goby}/appeal`)).status, 201);
  assert.equal((await sam.post(`/species/${goby}/appeal`)).status, 400);     // now pending again
  assert.equal((await owner.get(`/games/${gid}/review`)).data.pending.length, 1);
  await sam.del(`/catches/${pend.data.id}`);
});

test('challenges: open, vote to a majority, catch removed', async () => {
  assert.equal((await sam.post(`/catches/${firstCatch}/challenge`)).status, 400);   // own catch
  assert.equal((await jo.post(`/catches/${bigCatch}/challenge`)).status, 403);      // viewer
  const r = await sam.post(`/catches/${bigCatch}/challenge`);
  assert.equal(r.status, 201);
  assert.equal((await sam.post(`/catches/${bigCatch}/challenge`)).status, 400);     // only once
  let detail = (await owner.get(`/catches/${bigCatch}`)).data;
  assert.equal(detail.catch.status, 'challenged');
  assert.equal(detail.catch.points, 0);
  assert.equal(detail.voters, 2);

  let v = await sam.post(`/challenges/${r.data.id}/vote`, { vote: 'remove' });
  assert.equal(v.data.resolved, null);                         // 1 of 2 isn't a majority
  v = await owner.post(`/challenges/${r.data.id}/vote`, { vote: 'remove' });
  assert.equal(v.data.resolved, 'remove');
  detail = (await owner.get(`/catches/${bigCatch}`)).data;
  assert.equal(detail.catch.status, 'rejected');
  assert.equal(detail.catch.challenge.resolved_by, 'vote');
  assert.equal((await sam.post(`/challenges/${r.data.id}/vote`, { vote: 'keep' })).status, 400);
});

test('edit, favorite, permissions on other people’s catches', async () => {
  assert.equal((await owner.patch(`/catches/${firstCatch}`, form({ species_id: sid, weight: 5 }))).status, 403);
  const r = await sam.patch(`/catches/${firstCatch}`, form({ species_id: sid, weight: 2.5, weight_unit: 'lb', bait: 'Jig', caught_at: '2026-01-01T10:00', time_changed: 'true' }));
  assert.equal(r.status, 200);
  const d = (await sam.get(`/catches/${firstCatch}`)).data.catch;
  assert.equal(d.weight, 2.5);
  assert.equal(d.time_manual, true);
  assert.equal(d.points, 10);                                 // manual time: base points only
  assert.equal((await sam.post(`/catches/${firstCatch}/favorite`, { favorite: true })).data.is_favorite, true);
  assert.equal((await owner.post(`/catches/${firstCatch}/favorite`, { favorite: true })).status, 403);
});

test('trips: quick add, needs details, end creates catches', async () => {
  const t = (await sam.post(`/games/${gid}/trips`, { name: 'Dawn patrol', location: 'North Cove' })).data.trip;
  assert.equal((await sam.post(`/games/${gid}/trips`, {})).status, 409);
  const e = (await sam.post(`/trips/${t.id}/entries`)).data;
  let active = (await sam.get(`/games/${gid}/trips/active`)).data;
  assert.equal(active.entries[0].missing, 'species, weight, photo');
  assert.equal((await sam.post(`/trips/${t.id}/end`)).status, 400);
  await sam.patch(`/trip-entries/${e.id}`, form({ species_id: sid, weight: 1.5, weight_unit: 'lb' }, { photo: PNG }));
  active = (await sam.get(`/games/${gid}/trips/active`)).data;
  assert.equal(active.entries[0].missing, null);
  assert.equal((await owner.post(`/trips/${t.id}/entries`)).status, 403);
  const end = await sam.post(`/trips/${t.id}/end`);
  assert.equal(end.data.catches, 1);
  const view = (await owner.get(`/trips/${t.id}`)).data;
  assert.equal(view.trip.status, 'ended');
  assert.equal(view.catches.length, 1);
  const board = (await sam.get(`/games/${gid}/board`)).data;
  assert.equal(board.catches.find((c) => c.trip_id === t.id).location, 'North Cove');   // inherits the trip's location
  assert.equal((await sam.get(`/games/${gid}/trips?user=${sam.user.id}`)).data.trips.length, 1);
});

test('owner settings, species removal orphans catches, reassign', async () => {
  assert.equal((await sam.patch(`/games/${gid}`, { status: 'paused' })).status, 403);
  await owner.patch(`/games/${gid}`, { status: 'paused', code_visible_to_members: true });
  assert.equal((await sam.post(`/games/${gid}/catches`, catchForm({ species_id: sid, weight: 1 }))).status, 403);
  assert.equal((await sam.get(`/games/${gid}`)).data.game.join_code, 'trout');
  await owner.patch(`/games/${gid}`, { status: 'active' });

  await owner.del(`/species/${sid}`);
  let board = (await owner.get(`/games/${gid}/board`)).data;
  const orphan = board.catches.find((c) => c.id === firstCatch);
  assert.equal(orphan.species, null);
  assert.equal(orphan.points, 0);
  await owner.post(`/catches/${firstCatch}/reassign`, { species_id: zeroSid });
  board = (await owner.get(`/games/${gid}/board`)).data;
  assert.equal(board.catches.find((c) => c.id === firstCatch).species.id, zeroSid);
});

test('members: in-game name, leave, owner removes player with catches, delete game', async () => {
  await sam.patch(`/games/${gid}/members/me`, form({ display_name: 'Sammy' }, { background: PNG }));
  const me = (await sam.get(`/games/${gid}`)).data.me;
  assert.equal(me.display_name, 'Sammy');
  assert.match(me.background_url, /\/api\/images\//);
  assert.equal((await owner.del(`/games/${gid}/membership`)).status, 400);       // owner can't leave
  assert.equal((await jo.del(`/games/${gid}/membership`)).status, 200);
  await owner.del(`/games/${gid}/members/${sam.user.id}`);
  const board = (await owner.get(`/games/${gid}/board`)).data;
  assert.equal(board.catches.filter((c) => c.user_id === sam.user.id).length, 0);
  assert.equal((await owner.del(`/games/${gid}`, { confirm: 'wrong' })).status, 400);
  assert.equal((await owner.del(`/games/${gid}`, { confirm: 'Lake Wars' })).status, 200);
  assert.equal((await owner.get('/games')).data.games.length, 0);
});

test('profile edit and notification prefs', async () => {
  const r = await sam.patch('/auth/me', form({ name: 'Samuel', username: 'sam2' }, { avatar: PNG }));
  assert.equal(r.data.user.display_name, 'Samuel');
  assert.match(r.data.user.avatar_url, /\/api\/images\//);
  assert.equal((await sam.patch('/auth/me', form({ name: 'S', username: 'owner' }))).status, 409);
  assert.equal((await sam.get('/auth/notifications')).data.prefs.new_catch, true);
  await sam.patch('/auth/notifications', { new_catch: false });
  assert.equal((await sam.get('/auth/notifications')).data.prefs.new_catch, false);
  assert.equal((await sam.patch('/auth/notifications', { password_hash: false })).status, 400);
});

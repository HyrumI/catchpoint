// ============================================================
// CatchPoint push-notification Worker (CP-51, phase 2)
//
// Receives Supabase database webhooks, works out who to notify and why, and
// sends Web Push (VAPID + RFC 8291 aes128gcm) to each recipient's subscribed
// devices — honoring their per-event preferences.
//
// Secrets / vars (set with `wrangler secret put` or in the dashboard):
//   VAPID_PUBLIC_KEY            base64url, must match the key embedded in auth.js
//   VAPID_PRIVATE_KEY           base64url (the JWK "d" value)
//   VAPID_SUBJECT               e.g. "mailto:you@example.com"
//   SUPABASE_URL                https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY   service role key (bypasses RLS to read recipients)
//   WEBHOOK_SECRET              shared secret; Supabase webhook must send it as
//                               header  x-webhook-secret
// ============================================================

export default {
  async fetch(request, env) {
    if (request.method === 'GET') return new Response('catchpoint-push ok');
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

    if (!env.WEBHOOK_SECRET || request.headers.get('x-webhook-secret') !== env.WEBHOOK_SECRET) {
      return new Response('unauthorized', { status: 401 });
    }

    let body;
    try { body = await request.json(); }
    catch (e) { return new Response('bad json', { status: 400 }); }

    const url = new URL(request.url);
    try {
      if (url.pathname.endsWith('/debug-send')) {
        await notifyRaw(env, body.user_id, body);       // bypasses prefs, for testing
        return new Response('sent');
      }
      await handleWebhook(env, body);
      return new Response('ok');
    } catch (e) {
      console.log('handler error:', e && (e.stack || e.message));
      return new Response('error: ' + (e && e.message), { status: 500 });
    }
  }
};

// ---------- byte / base64url helpers ----------
function b64urlToBytes(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes) {
  const a = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < a.length; i++) bin += String.fromCharCode(a[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function concat(...arrs) {
  let len = 0; for (const a of arrs) len += a.length;
  const out = new Uint8Array(len);
  let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

// ---------- VAPID (ES256 JWT) ----------
async function importVapidKey(env) {
  const pub = b64urlToBytes(env.VAPID_PUBLIC_KEY); // 0x04 || x(32) || y(32)
  const jwk = {
    kty: 'EC', crv: 'P-256', ext: true,
    d: env.VAPID_PRIVATE_KEY,
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65))
  };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

async function vapidHeaders(env, endpoint) {
  const audience = new URL(endpoint).origin;
  const enc = (o) => bytesToB64url(new TextEncoder().encode(JSON.stringify(o)));
  const signingInput =
    enc({ typ: 'JWT', alg: 'ES256' }) + '.' +
    enc({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60, sub: env.VAPID_SUBJECT || 'mailto:admin@catchpoint.app' });
  const key = await importVapidKey(env);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key,
    new TextEncoder().encode(signingInput));
  const jwt = signingInput + '.' + bytesToB64url(sig);
  return { Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` };
}

// ---------- payload encryption (RFC 8291 / 8188, aes128gcm) ----------
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

async function encryptPayload(plaintext, uaPublicB64, authB64) {
  const uaPublic = b64urlToBytes(uaPublicB64); // 65 bytes
  const authSecret = b64urlToBytes(authB64);   // 16 bytes

  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey)); // 65 bytes
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));

  // IKM = HKDF(salt=authSecret, ikm=ecdh, info="WebPush: info\0"||uaPublic||asPublic)
  const authInfo = concat(new TextEncoder().encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, authInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, new TextEncoder().encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, new TextEncoder().encode('Content-Encoding: nonce\0'), 12);

  const record = concat(plaintext, new Uint8Array([0x02])); // 0x02 = last-record delimiter
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, record));

  // header = salt(16) || rs(4, BE) || idlen(1) || keyid(asPublic, 65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPublic, 21);
  return concat(header, ct);
}

async function sendPush(env, sub, payloadObj) {
  const body = await encryptPayload(new TextEncoder().encode(JSON.stringify(payloadObj)), sub.p256dh, sub.auth);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      ...(await vapidHeaders(env, sub.endpoint)),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '86400'
    },
    body
  });
}

// ---------- Supabase REST (service role) ----------
async function sb(env, path, opts = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  if (!res.ok) throw new Error(`sb ${path} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function gameRow(env, id) {
  const rows = await sb(env, `games?id=eq.${id}&select=id,name,owner_id,weight_unit,first_catch_bonus,first_catch_enabled,record_bonus,record_enabled,record_margin,big_fish_enabled,big_fish_bonus,big_fish_threshold`);
  return rows[0];
}
async function userLabel(env, id) {
  const rows = await sb(env, `profiles?id=eq.${id}&select=username,display_name`);
  const p = rows[0];
  return p ? (p.display_name || p.username || 'Someone') : 'Someone';
}

// Send to a set of users, filtered by their notification preference for `prefKey`.
async function notifyUsers(env, userIds, prefKey, payload) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return;
  const inList = `(${ids.join(',')})`;
  const prefs = await sb(env, `notification_prefs?user_id=in.${inList}&select=user_id,${prefKey}`);
  const allowed = ids.filter((u) => prefs.some((p) => p.user_id === u && p[prefKey]));
  if (!allowed.length) return;
  const subs = await sb(env, `push_subscriptions?user_id=in.(${allowed.join(',')})&select=user_id,endpoint,p256dh,auth`);
  await deliver(env, subs, payload);
}

// Send to one user regardless of prefs (debug helper).
async function notifyRaw(env, userId, payload) {
  if (!userId) return;
  const subs = await sb(env, `push_subscriptions?user_id=eq.${userId}&select=user_id,endpoint,p256dh,auth`);
  await deliver(env, subs, {
    title: payload.title || 'CatchPoint',
    body: payload.body || 'Test notification',
    url: payload.url || 'home.html'
  });
}

async function deliver(env, subs, payload) {
  for (const s of subs || []) {
    try {
      const res = await sendPush(env, s, payload);
      if (res.status === 404 || res.status === 410) {
        await sb(env, `push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE' });
      } else if (!res.ok) {
        console.log('push', res.status, await res.text());
      }
    } catch (e) {
      console.log('deliver error:', e && e.message);
    }
  }
}

// ============================================================
// Scoring engine — ported from game.js (keep in sync). Used to detect
// record changes and leaderboard rank changes that raw rows can't tell us.
// ============================================================
function effectivePoints(sp) {
  return (sp && sp.status === 'active') ? (Number(sp.points) || 0) : 0;
}
function computeGameScores(game, catches) {
  const margin = Number(game.record_margin) || 0;
  const firstBonus = game.first_catch_enabled === false ? 0 : (Number(game.first_catch_bonus) || 0);
  const recordBonus = game.record_enabled === false ? 0 : (Number(game.record_bonus) || 0);
  const bigEnabled = game.big_fish_enabled === true;
  const bigBonus = Number(game.big_fish_bonus) || 0;
  const bigDefault = game.big_fish_threshold != null ? Number(game.big_fish_threshold) : null;

  const perCatch = {};
  const breakdown = {};
  const bySpecies = {};
  for (const c of catches) {
    const sp = c.species || {};
    if (sp.status === 'active' && c.status === 'approved') (bySpecies[sp.id] = bySpecies[sp.id] || []).push(c);
  }
  for (const sid in bySpecies) {
    const list = bySpecies[sid].slice().sort((a, b) =>
      (new Date(a.caught_at) - new Date(b.caught_at)) || (a.id < b.id ? -1 : 1));
    for (const c of list) {
      const base = effectivePoints(c.species);
      breakdown[c.id] = { base, firstCatch: 0, record: 0, bigFish: 0 };
      perCatch[c.id] = base;
    }
    let record = null, firstAssigned = false, currentRecordId = null;
    for (const c of list.filter((c) => !c.time_manual)) {
      let fc = 0, rec = 0, big = 0;
      if (!firstAssigned) { fc = firstBonus; firstAssigned = true; }
      if (c.weight != null) {
        const w = Number(c.weight);
        if (record === null) { record = w; }
        else if (w >= record + margin) { rec = recordBonus; record = w; currentRecordId = c.id; }
        if (bigEnabled && bigBonus) {
          const thr = (c.species && c.species.big_fish_threshold != null) ? Number(c.species.big_fish_threshold) : bigDefault;
          if (thr != null && w >= thr) big = bigBonus;
        }
      }
      breakdown[c.id].firstCatch = fc;
      breakdown[c.id].record = rec;
      breakdown[c.id].bigFish = big;
      perCatch[c.id] = breakdown[c.id].base + fc + rec + big;
    }
    if (currentRecordId) breakdown[currentRecordId].isCurrentRecord = true;
  }

  const perPlayer = {};
  for (const c of catches) {
    if (!c.species) continue;
    const sp = c.species;
    if (c.status && c.status !== 'approved') continue;
    if (sp.status === 'rejected') continue;
    const u = c.user_id;
    const p = perPlayer[u] = perPlayer[u] || { score: 0 };
    p.score += perCatch[c.id] || 0;
  }
  return { perCatch, breakdown, perPlayer };
}

function ranksByScore(scores) {
  const arr = Object.entries(scores.perPlayer).map(([uid, p]) => ({ uid, score: p.score }));
  arr.sort((a, b) => b.score - a.score || (a.uid < b.uid ? -1 : 1));
  const r = {};
  arr.forEach((x, i) => { r[x.uid] = i + 1; });
  return r;
}
function currentRecordCatch(scores, catches, sid) {
  for (const c of catches) {
    if (c.species && c.species.id === sid && scores.breakdown[c.id] && scores.breakdown[c.id].isCurrentRecord) return c;
  }
  return null;
}

// ============================================================
// Webhook routing
// ============================================================
async function handleWebhook(env, evt) {
  const { table, type, record, old_record } = evt;
  if (table === 'challenges' && type === 'INSERT') return onChallengeOpened(env, record);
  if (table === 'challenges' && type === 'UPDATE') return onChallengeUpdated(env, record, old_record);
  if (table === 'catches' && type === 'INSERT') return onNewCatch(env, record);
  if (table === 'species_requests' && type === 'INSERT') return onValuationRequest(env, record);
  if (table === 'species_requests' && type === 'UPDATE') return onValuationDecision(env, record, old_record);
  if (table === 'species_appeals' && type === 'INSERT') return onAppeal(env, record);
  if (table === 'species' && type === 'INSERT') return onSpeciesInsert(env, record);
  if (table === 'species' && type === 'UPDATE') return onSpeciesDecision(env, record, old_record);
}

async function gameMembers(env, gameId, excludeViewers = true) {
  const rows = await sb(env, `game_members?game_id=eq.${gameId}${excludeViewers ? '&role=neq.viewer' : ''}&select=user_id`);
  return rows.map((m) => m.user_id);
}

async function onChallengeOpened(env, ch) {
  const rows = await sb(env, `catches?id=eq.${ch.catch_id}&select=id,user_id,game_id,species(name)`);
  const c = rows[0]; if (!c) return;
  const game = await gameRow(env, c.game_id);
  const spName = (c.species && c.species.name) || 'catch';
  const link = `catch.html?id=${c.game_id}&catch=${c.id}`;
  if (c.user_id !== ch.opened_by) {
    await notifyUsers(env, [c.user_id], 'challenged', {
      title: 'Your catch was challenged',
      body: `Your ${spName} in ${game.name} is under challenge.`, url: link, tag: `ch-${ch.id}`
    });
  }
  const members = await gameMembers(env, c.game_id);
  const voters = members.filter((u) => u !== ch.opened_by && u !== c.user_id);
  await notifyUsers(env, voters, 'vote_needed', {
    title: 'A challenge needs your vote',
    body: `A ${spName} in ${game.name} was challenged — cast your vote.`, url: link, tag: `ch-${ch.id}`
  });
}

async function onChallengeUpdated(env, ch, old) {
  if (!old || old.status !== 'open' || ch.status !== 'resolved') return;
  const rows = await sb(env, `catches?id=eq.${ch.catch_id}&select=id,user_id,game_id,species(name)`);
  const c = rows[0]; if (!c) return;
  const game = await gameRow(env, c.game_id);
  const kept = ch.result === 'keep';
  await notifyUsers(env, [c.user_id], 'my_submissions', {
    title: kept ? 'Challenge resolved: kept' : 'Challenge resolved: removed',
    body: `Your ${(c.species && c.species.name) || 'catch'} in ${game.name} was ${kept ? 'kept' : 'removed'}.`,
    url: `catch.html?id=${c.game_id}&catch=${c.id}`, tag: `chr-${ch.id}`
  });
}

async function onNewCatch(env, rec) {
  const game = await gameRow(env, rec.game_id);
  if (!game) return;
  const catches = await sb(env, `catches?game_id=eq.${rec.game_id}&select=id,user_id,weight,caught_at,time_manual,status,species(id,name,status,points,big_fish_threshold)`);
  const withoutNew = catches.filter((c) => c.id !== rec.id);
  const after = computeGameScores(game, catches);
  const before = computeGameScores(game, withoutNew);

  const members = await gameMembers(env, rec.game_id);
  const submitter = rec.user_id;
  const submitterName = await userLabel(env, submitter);
  const newRow = catches.find((c) => c.id === rec.id);
  const spName = (newRow && newRow.species && newRow.species.name) || 'fish';

  // new catch
  await notifyUsers(env, members.filter((u) => u !== submitter), 'new_catch', {
    title: `New catch in ${game.name}`,
    body: `${submitterName} logged a ${spName}.`, url: `game.html?id=${game.id}`, tag: `catch-${rec.id}`
  });

  // record set / beaten
  const sid = rec.species_id;
  if (sid) {
    const afterRec = currentRecordCatch(after, catches, sid);
    const beforeRec = currentRecordCatch(before, withoutNew, sid);
    if (afterRec && afterRec.id === rec.id && (!beforeRec || beforeRec.id !== rec.id)) {
      await notifyUsers(env, members.filter((u) => u !== submitter), 'records', {
        title: `New record in ${game.name}`,
        body: `${submitterName} set a new ${spName} record: ${rec.weight} ${game.weight_unit}.`,
        url: `game.html?id=${game.id}`, tag: `rec-${sid}`
      });
    }
  }

  // leaderboard lead-loss: anyone whose rank got worse because of this catch
  const rBefore = ranksByScore(before);
  const rAfter = ranksByScore(after);
  const dropped = Object.keys(rAfter).filter((u) => u !== submitter && rBefore[u] != null && rAfter[u] > rBefore[u]);
  for (const u of dropped) {
    await notifyUsers(env, [u], 'lead_loss', {
      title: `You slipped to #${rAfter[u]}`,
      body: `${submitterName} passed you in ${game.name}. You're now #${rAfter[u]}.`,
      url: `game.html?id=${game.id}`, tag: `rank-${game.id}`
    });
  }
}

async function onValuationRequest(env, req) {
  const game = await gameRow(env, req.game_id);
  if (!game || game.owner_id === req.requested_by) return;
  await notifyUsers(env, [game.owner_id], 'owner_review', {
    title: 'Valuation request',
    body: `Someone asked you to value a fish in ${game.name}.`,
    url: `game-settings.html?id=${game.id}`, tag: `vr-${req.id}`
  });
}

async function onValuationDecision(env, req, old) {
  if (!old || old.status !== 'pending' || req.status === old.status) return;
  const game = await gameRow(env, req.game_id);
  const verb = req.status === 'approved' ? 'approved' : (req.status === 'denied' ? 'denied' : req.status);
  await notifyUsers(env, [req.requested_by], 'my_submissions', {
    title: `Valuation ${verb}`,
    body: `Your valuation request in ${game.name} was ${verb}.`,
    url: `game.html?id=${game.id}`, tag: `vrd-${req.id}`
  });
}

async function onAppeal(env, ap) {
  const game = await gameRow(env, ap.game_id);
  if (!game || game.owner_id === ap.appealed_by) return;
  await notifyUsers(env, [game.owner_id], 'owner_review', {
    title: 'Species appeal',
    body: `Someone appealed a rejected species in ${game.name}.`,
    url: `game-settings.html?id=${game.id}`, tag: `ap-${ap.id}`
  });
}

async function onSpeciesInsert(env, sp) {
  if (sp.status !== 'pending' || !sp.suggested_by) return;
  const game = await gameRow(env, sp.game_id);
  if (!game || game.owner_id === sp.suggested_by) return;
  await notifyUsers(env, [game.owner_id], 'owner_review', {
    title: 'New species suggestion',
    body: `"${sp.name}" was suggested in ${game.name}.`,
    url: `game-settings.html?id=${game.id}`, tag: `sp-${sp.id}`
  });
}

async function onSpeciesDecision(env, sp, old) {
  if (!old || old.status !== 'pending' || sp.status === old.status || !sp.suggested_by) return;
  const game = await gameRow(env, sp.game_id);
  const verb = sp.status === 'active' ? 'approved' : (sp.status === 'rejected' ? 'rejected' : sp.status);
  await notifyUsers(env, [sp.suggested_by], 'my_submissions', {
    title: `Species ${verb}`,
    body: `Your suggestion "${sp.name}" was ${verb} in ${game.name}.`,
    url: `game.html?id=${game.id}`, tag: `spd-${sp.id}`
  });
}

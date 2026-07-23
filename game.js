// ============================================================
// game.js  --  in-game pages
// Ticket 2: game landing, owner species/bonus settings + approval queues.
// Ticket 3: catch submission, your-catches view, owner catch-field settings.
// Ticket 4: scoring engine (browser-side), leaderboard, feed, player pages.
//
// Reuses helpers defined globally in auth.js: sb, esc, showBanner, formatTime,
// requireProfile, fillTopbar, fetchUsernames, logout, txt, intVal, floatVal.
// Load order on these pages: supabase.js -> auth.js -> game.js
// ============================================================

function gameIdFromUrl(){ return new URLSearchParams(location.search).get('id'); }

async function loadGame(id){
  const { data, error } = await sb.from('games')
    .select('id, name, owner_id, has_password, status, first_catch_bonus, first_catch_enabled, record_bonus, record_enabled, record_margin, big_fish_enabled, big_fish_bonus, big_fish_threshold, weight_required, weight_unit, length_required, length_unit, show_species_count, show_total_catches, show_biggest_fish, show_catch_rate, min_trip_minutes, join_code, code_visible_to_members, created_at')
    .eq('id', id).single();
  if(error) return null;
  applyMemberBg(id);
  return data;
}

// Per-player game background photo (full-page, behind a dark scrim). Each
// member picks their own in player-settings, so it's scoped to the current
// user's game_members row. Applied on every in-game page since they all
// load through loadGame().
async function applyMemberBg(gid){
  const { data: { session } } = await sb.auth.getSession();
  const uid = session?.user?.id;
  if(!uid) return;
  const { data } = await sb.from('game_members')
    .select('background_url').eq('game_id', gid).eq('user_id', uid).maybeSingle();
  if(!data || !data.background_url) return;
  document.body.classList.add('has-game-bg');
  document.body.style.setProperty('--game-bg', `url("${data.background_url}")`);
}

async function getMemberRole(gameId, userId){
  const { data } = await sb.from('game_members')
    .select('role').eq('game_id', gameId).eq('user_id', userId).maybeSingle();
  return data?.role || null; // null = not a member, 'player', or 'viewer'
}

async function isMember(gameId, userId){
  return !!(await getMemberRole(gameId, userId));
}

// Signed URLs are cached in sessionStorage for 55 min (TTL is 1 h).
// Stable URLs within a session let the browser cache the photo itself,
// so the same photo is not re-downloaded from Supabase on every render.
const _URL_TTL = 55 * 60 * 1000;
function _urlCache(){ try{ return JSON.parse(sessionStorage.getItem('cp_url_cache')||'{}'); }catch{ return {}; } }
function _saveUrlCache(c){ try{ sessionStorage.setItem('cp_url_cache', JSON.stringify(c)); }catch{} }

async function signedUrl(path){
  if(!path) return null;
  const cache = _urlCache();
  const hit = cache[path];
  if(hit && hit.e > Date.now()) return hit.u;
  const { data, error } = await sb.storage.from('catch-photos').createSignedUrl(path, 3600);
  if(error || !data?.signedUrl) return null;
  cache[path] = { u: data.signedUrl, e: Date.now() + _URL_TTL };
  _saveUrlCache(cache);
  return data.signedUrl;
}

// Batch-sign many paths -> { path: signedUrl }, using session cache
async function signedUrls(paths){
  const map = {};
  const unique = [...new Set((paths||[]).filter(Boolean))];
  if(!unique.length) return map;
  const cache = _urlCache(); const now = Date.now();
  const missing = [];
  for(const p of unique){
    const hit = cache[p];
    if(hit && hit.e > now){ map[p] = hit.u; } else { missing.push(p); }
  }
  if(missing.length){
    const { data } = await sb.storage.from('catch-photos').createSignedUrls(missing, 3600);
    for(const d of (data||[])){ if(d.signedUrl && !d.error){
      map[d.path] = d.signedUrl;
      cache[d.path] = { u: d.signedUrl, e: now + _URL_TTL };
    }}
    _saveUrlCache(cache);
  }
  return map;
}

// Label for a catch, accounting for challenge state first, then species pricing.
function catchLabel(c, sp, breakdownEntry){
  if(c.status==='challenged') return '<span class="bounty-chip" style="background:var(--warn);color:#1a1206;border-color:var(--warn);">under challenge</span>';
  if(c.status==='rejected')   return '<span class="muted">removed by vote \u2014 0 pts</span>';
  return pointsLabel(sp, breakdownEntry);
}

// Build a small action control for a catch row. `isViewer` = read-only member.
// CP-53: challenging now happens only inside the catch modal, so rows show at
// most a Vote button when there's an open challenge.
function catchAction(c, ch, isViewer){
  if(isViewer) return '';
  if(ch && ch.status==='open') return `<button class="btn btn-ghost" data-open-catch="${c.id}">Vote</button>`;
  return '';
}

// Fetch challenges for a set of catch ids -> { catchId: { id, status } }
async function fetchChallengeMap(catchIds){
  const map={}; const ids=[...new Set((catchIds||[]).filter(Boolean))];
  if(ids.length===0) return map;
  const { data } = await sb.from('challenges').select('id, catch_id, status').in('catch_id', ids);
  (data||[]).forEach(ch=>{ map[ch.catch_id]=ch; });
  return map;
}

async function openChallengeAndGo(gid, catchId){
  const { error } = await sb.rpc('open_challenge', { p_catch: catchId });
  if(error) return showBanner(error.message || 'Could not open challenge.', true);
  _catchModalDirty = true;                 // feed/leaderboard refresh on modal close
  await openCatchModal(gid, catchId);      // CP-23: show the vote UI in the modal
}

async function fetchProfiles(ids){
  const map={}; const u=[...new Set((ids||[]).filter(Boolean))];
  if(u.length===0) return map;
  const { data } = await sb.from('profiles').select('id, username, display_name, avatar_url').in('id', u);
  (data||[]).forEach(p=>{ map[p.id]=p; });
  return map;
}

// ============================================================
// Scoring engine (browser-side)
// ============================================================
function effectivePoints(sp){
  return (sp && sp.status==='active') ? (Number(sp.points)||0) : 0;
}

// Build the points label for a catch. Active species show base points plus a
// small chip for each bonus earned so people can see why totals differ.
// Non-active species show a status label instead.
function pointsLabel(sp, breakdownEntry){
  if(sp.status==='pending')  return '<span class="muted">awaiting pricing</span>';
  if(sp.status==='rejected') return '<span class="muted">not approved \u2014 0 pts</span>';
  if(sp.status==='retired')  return '<span class="muted">retired \u2014 0 pts</span>';
  const b = breakdownEntry || { base:(Number(sp.points)||0), firstCatch:0, record:0, bigFish:0 };
  let html = `<span class="bounty-chip">${b.base} pts</span>`;
  if(b.firstCatch) html += ` <span class="bounty-chip" style="color:#d1fae5;border-color:#194531;">+${b.firstCatch} First Catch</span>`;
  if(b.record && b.isCurrentRecord)  html += ` <span class="bounty-chip" style="color:#ffe6b0;border-color:#4a3410;">+${b.record} Current Record</span>`;
  if(b.record && !b.isCurrentRecord) html += ` <span class="bounty-chip" style="color:#ffe6b0;border-color:#4a3410;">+${b.record} Previous Record</span>`;
  if(b.bigFish) html += ` <span class="bounty-chip" style="color:#bfe3ff;border-color:#123047;">+${b.bigFish} Big Fish</span>`;
  return html;
}

// Given the game settings and all approved catches, return:
//   perCatch:  { catchId -> points (species pts + bonuses) }
//   perPlayer: { userId -> { score, total, species:Set, biggest:{weight,species,id} } }
function computeGameScores(game, catches){
  const margin      = Number(game.record_margin)||0;
  // CP-40: each bonus can be toggled off (default on for first/record, off for big fish)
  const firstBonus  = game.first_catch_enabled === false ? 0 : (Number(game.first_catch_bonus)||0);
  const recordBonus = game.record_enabled     === false ? 0 : (Number(game.record_bonus)||0);
  // CP-41: big fish bonus — weight >= threshold (per-species override, else game default)
  const bigEnabled  = game.big_fish_enabled === true;
  const bigBonus    = Number(game.big_fish_bonus)||0;
  const bigDefault  = game.big_fish_threshold != null ? Number(game.big_fish_threshold) : null;

  const perCatch = {};        // catchId -> total points
  const breakdown = {};       // catchId -> { base, firstCatch, record }

  // bonuses are computed within each active species, across all anglers
  const bySpecies = {};
  for(const c of catches){
    const sp = c.species || {};
    if(sp.status==='active' && c.status==='approved'){ (bySpecies[sp.id] = bySpecies[sp.id] || []).push(c); }
  }
  for(const sid in bySpecies){
    const list = bySpecies[sid].slice().sort((a,b)=>
      (new Date(a.caught_at) - new Date(b.caught_at)) || (a.id < b.id ? -1 : 1));
    // base points for all catches; bonuses computed separately over non-manual catches only
    for(const c of list){
      const base = effectivePoints(c.species);
      breakdown[c.id] = { base, firstCatch: 0, record: 0, bigFish: 0 };
      perCatch[c.id] = base;
    }
    let record = null;
    let firstAssigned = false;
    let currentRecordId = null;
    for(const c of list.filter(c=>!c.time_manual)){
      let fc = 0, rec = 0, big = 0;
      if(!firstAssigned){ fc = firstBonus; firstAssigned = true; } // earliest non-manual = first catch
      if(c.weight != null){
        const w = Number(c.weight);
        if(record === null){ record = w; }                 // first weighed non-manual sets the record, no bonus
        else if(w >= record + margin){ rec = recordBonus; record = w; currentRecordId = c.id; }
        if(bigEnabled && bigBonus){                         // big fish: NA/manual already excluded
          const thr = (c.species && c.species.big_fish_threshold != null)
            ? Number(c.species.big_fish_threshold) : bigDefault;
          if(thr != null && w >= thr) big = bigBonus;
        }
      }
      breakdown[c.id].firstCatch = fc;
      breakdown[c.id].record = rec;
      breakdown[c.id].bigFish = big;
      perCatch[c.id] = breakdown[c.id].base + fc + rec + big;
    }
    if(currentRecordId) breakdown[currentRecordId].isCurrentRecord = true;
  }

  const perPlayer = {};
  for(const c of catches){
    if(!c.species) continue;                          // orphaned (species removed) -> unscored until reassigned
    const sp = c.species;
    if(c.status && c.status!=='approved') continue;  // challenged / removed-by-vote -> out of stats
    if(sp.status==='rejected') continue;             // rejected species -> out of stats
    const u = c.user_id;
    const p = perPlayer[u] = perPlayer[u] || { score:0, total:0, species:new Set(), biggest:null };
    p.score += perCatch[c.id] || 0;
    p.total += 1;
    if(sp.status==='active') p.species.add(sp.id);
    if(c.weight != null && (p.biggest===null || Number(c.weight) > Number(p.biggest.weight))){
      p.biggest = { weight:c.weight, species:sp.name, id:c.id };
    }
  }
  return { perCatch, breakdown, perPlayer };
}

// ============================================================
// Game landing page (leaderboard + feed + species reference)
// ============================================================
async function initGameView(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'gvName', userId:'gvUser', avatarId:'gvAvatar' });

  const gid = gameIdFromUrl();
  if(!gid){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  const role = await getMemberRole(gid, profile.id);
  if(!role){ showBanner('You are not a member of this game.', true); return; }
  const isViewer = role === 'viewer';

  document.getElementById('gameTitle').textContent = game.name;
  const ownerMap = await fetchUsernames([game.owner_id]);
  document.getElementById('gameOwner').textContent = '@'+(ownerMap[game.owner_id] || '?');

  const bonus = document.getElementById('bonusSummary');
  if(bonus){
    const bits = [];
    if(game.first_catch_enabled !== false) bits.push(`First-catch bonus: ${game.first_catch_bonus} pts`);
    if(game.record_enabled !== false)      bits.push(`Record bonus: ${game.record_bonus} pts \u00b7 margin ${game.record_margin} ${game.weight_unit}`);
    if(game.big_fish_enabled === true && game.big_fish_threshold != null)
      bits.push(`Big fish: +${game.big_fish_bonus} pts at \u2265${game.big_fish_threshold} ${game.weight_unit}`);
    bonus.textContent = bits.length ? bits.join(' \u00b7 ') : 'No bonuses enabled.';
  }

  const joinCodeSection = document.getElementById('joinCodeSection');
  if(joinCodeSection && game.join_code && (game.owner_id === profile.id || game.code_visible_to_members)){
    joinCodeSection.style.display = '';
    const codeEl = document.getElementById('joinCodeDisplay');
    if(codeEl) codeEl.textContent = game.join_code;
  }

  const isActive = (game.status || 'active') === 'active';
  const statusBanner = document.getElementById('statusBanner');
  if(statusBanner){
    if(game.status === 'paused'){
      statusBanner.textContent = 'This game is paused. New catches are temporarily blocked.';
      statusBanner.style.display = '';
    } else if(game.status === 'ended'){
      statusBanner.textContent = 'This game has ended. No new catches can be submitted.';
      statusBanner.style.display = '';
    }
  }

  const submitLink = document.getElementById('submitCatchLink');
  if(submitLink){
    if(isViewer || !isActive) submitLink.style.display='none';
    else submitLink.href=`catch-submit.html?id=${gid}`;
  }
  const tripLink = document.getElementById('tripLink');   // CP-16
  if(tripLink){
    if(isViewer || !isActive) tripLink.style.display='none';
    else { tripLink.href=`trip.html?id=${gid}`; tripLink.style.display=''; }
  }
  const myLink = document.getElementById('myCatchesLink');
  if(myLink){ if(!isViewer) myLink.href=`player.html?id=${gid}&user=${profile.id}`; else myLink.style.display='none'; }
  const mySettingsLink = document.getElementById('mySettingsLink');
  if(mySettingsLink){ mySettingsLink.href=`player-settings.html?id=${gid}`; mySettingsLink.style.display=''; }

  const manage = document.getElementById('manageLink');
  if(manage){
    if(game.owner_id === profile.id){
      manage.href = `game-settings.html?id=${gid}`;
      manage.style.display='';
      const n = await countPendingDecisions(gid);
      const badge = document.getElementById('manageBadge');
      if(badge && n > 0){ badge.textContent = n; badge.style.display=''; }
    } else {
      manage.style.display='none';
    }
  }

  const refreshBtn = document.getElementById('refreshBtn');
  if(refreshBtn) refreshBtn.addEventListener('click', ()=>refreshGameBoards(gid, game, profile.id, isViewer));

  await refreshGameBoards(gid, game, profile.id, isViewer);

  // CP-23: refresh boards after a catch-modal action; auto-open on deep link
  _catchModalRefresh = ()=> refreshGameBoards(gid, game, profile.id, isViewer);
  const deepCatch = new URLSearchParams(location.search).get('catch');
  if(deepCatch) openCatchModal(gid, deepCatch);
}

async function refreshGameBoards(gid, game, myId, isViewer){
  // Lightweight query for scoring — no photos, no display-only fields
  const [{ data: scoreCatches }, { data: mem }] = await Promise.all([
    sb.from('catches')
      .select('id, user_id, weight, caught_at, time_manual, status, trip_id, species(id, name, status, points, big_fish_threshold)')
      .eq('game_id', gid),
    sb.from('game_members').select('user_id, role, display_name').eq('game_id', gid)
  ]);
  const playerIds = (mem||[]).filter(m=>m.role!=='viewer').map(m=>m.user_id);
  const memberNames = {};
  (mem||[]).forEach(m=>{ if(m.display_name) memberNames[m.user_id]=m.display_name; });
  const scores = computeGameScores(game, scoreCatches||[]);
  const profilesMap = await fetchProfiles(playerIds);
  // CP-16.5: catch-rate stat over qualifying trips (duration >= min_trip_minutes)
  let rateByUser = {};
  if(game.show_catch_rate){
    const { data: trips } = await sb.from('trips')
      .select('id, user_id, started_at, ended_at').eq('game_id', gid).eq('status','ended');
    rateByUser = computeCatchRate(trips||[], scoreCatches||[], game.min_trip_minutes);
  }
  renderLeaderboard(gid, game, playerIds, profilesMap, scores, memberNames, rateByUser);
  renderSpeciesCollection('gameStats', gid, scoreCatches||[], undefined, game.owner_id === myId);
  await Promise.all([
    renderFeed(gid, game, scores, myId, 0, isViewer),
    renderGameCarousel(gid, game, scoreCatches||[], scores)
  ]);
}

// CP-34: species collection grid ("Fish Dex"). Shows every ACTIVE species in
// the game as a fish silhouette + name; species that have been caught render
// in full colour with their catch count, uncaught species render as a greyed-
// out silhouette (name only). Pass userId to scope the counts — and so the
// caught/locked split — to a single player; omit it for the whole-game view.
// Rendered inside the same collapsible <details> panel the old count chips
// used: sibling <summary id="<hostId>Summary"> in <details id="<hostId>Panel">.
// Re-render hook for the current collection grid, so the add-species popup can
// refresh it after inserting a fish. Set on every render.
let _speciesCollectionRefresh = null;

// `canAdd` shows an owner-only "+" tile that opens the add-species popup
// (game-wide view only; omit for a single player's collection).
async function renderSpeciesCollection(hostId, gid, catches, userId, canAdd){
  const host = document.getElementById(hostId); if(!host) return;
  const panel = document.getElementById(hostId + 'Panel');
  const summary = document.getElementById(hostId + 'Summary');
  _speciesCollectionRefresh = ()=> renderSpeciesCollection(hostId, gid, catches, userId, canAdd);

  const { data: species, error } = await sb.from('species')
    .select('id, name, points, catalog_key, image_path')
    .eq('game_id', gid).eq('status', 'active').order('name');
  if(error){ host.innerHTML = ''; if(panel) panel.style.display = 'none'; return; }
  const list = species || [];
  // Nothing to show and can't add: hide the panel. If the owner CAN add, keep
  // it open with just the "+" tile so a fresh game isn't a dead end.
  if(list.length === 0 && !canAdd){ host.innerHTML = ''; if(panel) panel.style.display = 'none'; return; }
  if(panel) panel.style.display = '';

  // Approved-catch counts per species id, scoped to userId when given.
  const counts = new Map();
  for(const c of catches){
    if(userId && c.user_id !== userId) continue;
    if(c.status && c.status !== 'approved') continue;
    const sp = c.species;
    if(!sp || sp.status !== 'active') continue;
    counts.set(sp.id, (counts.get(sp.id) || 0) + 1);
  }

  // Caught tiles first (highest count first), then locked species by name.
  const rows = list.map(s => ({ s, n: counts.get(s.id) || 0 }));
  rows.sort((a,b)=> (b.n>0) - (a.n>0) || b.n - a.n || a.s.name.localeCompare(b.s.name));
  const caught = rows.filter(r => r.n > 0).length;

  const addTile = canAdd
    ? `<div class="fish-tile fish-tile-add" data-add-species="1" role="button" tabindex="0" title="Add a species">` +
        `<div class="fish-add-plus">+</div><div class="fish-name">Add species</div>` +
      `</div>`
    : '';

  host.innerHTML =
    `<div class="species-collection">` +
    rows.map(({s,n})=>
      `<div class="fish-tile${n>0 ? '' : ' locked'}" data-species-id="${s.id}" role="button" tabindex="0" title="View ${esc(s.name)}">` +
        `<div class="fish-cell">${speciesArtHTML(s)}</div>` +
        `<div class="fish-points">${s.points} pts</div>` +
        `<div class="fish-name">${esc(s.name)}</div>` +
        (n>0 ? `<div class="fish-count">×${n}</div>` : '') +
      `</div>`
    ).join('') +
    addTile +
    `</div>`;

  // Click / keyboard: "+" opens the add-species popup; any other tile opens the
  // detail popup (works for caught and uncaught fish).
  const openFromEvent = (e)=>{
    const tile = e.target.closest('.fish-tile'); if(!tile) return;
    if(tile.hasAttribute('data-add-species')){ openAddSpeciesModal(gid); return; }
    const sid = tile.getAttribute('data-species-id'); if(sid) openSpeciesModal(gid, sid);
  };
  host.onclick = openFromEvent;
  host.onkeydown = (e)=>{ if(e.key==='Enter' || e.key===' '){ e.preventDefault(); openFromEvent(e); } };

  if(panel && summary){
    const setLabel = ()=>{ summary.textContent = `${panel.open ? 'Hide' : 'Show'} collection (${caught}/${list.length})`; };
    setLabel();
    panel.ontoggle = setLabel;   // property assignment: safe to re-run each render
  }
}

// ============================================================
// Species detail popup ("Fish Dex" entry) — CP-34
// Bigger artwork, game-scoped catch stats, and an expandable Info section
// with the fish's description. The owner can edit name / points / big-fish
// threshold / art / description inline (auto-saved) and remove the species.
// Opened from any species tile in a collection grid.
// ============================================================
// Set when an owner edit changes something the grid shows, so closing the
// popup refreshes the grid behind it.
let _speciesModalDirty = false;

function ensureSpeciesModal(){
  let ov = document.getElementById('speciesModal');
  if(ov) return ov;
  ov = document.createElement('div');
  ov.id = 'speciesModal'; ov.className = 'modal-overlay';
  ov.innerHTML =
    `<div class="modal-card" role="dialog" aria-modal="true" aria-label="Species detail">
       <button type="button" class="modal-close" aria-label="Close">✕</button>
       <div id="speciesModalBody"></div>
     </div>`;
  document.body.appendChild(ov);
  ov.querySelector('.modal-close').addEventListener('click', closeSpeciesModal);
  ov.addEventListener('click', (e)=>{ if(e.target===ov) closeSpeciesModal(); });
  document.addEventListener('keydown', (e)=>{ if(e.key==='Escape' && ov.style.display==='flex') closeSpeciesModal(); });
  return ov;
}

function closeSpeciesModal(){
  const ov = document.getElementById('speciesModal');
  if(ov) ov.style.display='none';
  document.body.classList.remove('modal-open');
  if(_speciesModalDirty){ _speciesModalDirty = false; if(typeof _speciesCollectionRefresh === 'function') _speciesCollectionRefresh(); }
}

// Self-sufficient (loads profile + game), so any tile only needs gid + id.
async function openSpeciesModal(gid, speciesId){
  const profile = await requireProfile(); if(!profile) return;
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  const ov = ensureSpeciesModal();
  _speciesModalDirty = false;
  document.getElementById('speciesModalBody').innerHTML = '<div class="muted">Loading…</div>';
  ov.style.display = 'flex';
  document.body.classList.add('modal-open');
  await renderSpeciesDetail(gid, game, speciesId, profile.id);
}

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function monthName(d){ return MONTH_NAMES[d.getMonth()]; }
// Round the catch time to the nearest hour, e.g. "7:00 PM" (7:20 -> 7:00, 7:40 -> 8:00).
function roundedHourLabel(d){
  const dd = new Date(d);
  if(dd.getMinutes() >= 30) dd.setHours(dd.getHours() + 1);
  const h = dd.getHours();
  const ampm = h < 12 ? 'AM' : 'PM';
  const h12 = (h % 12) || 12;
  return `${h12}:00 ${ampm}`;
}
// All keys tied for the highest count in a Map<key, count> -> { keys:[...], n }
// (or null if empty). Every tied key is returned so the popup can show them all.
function topOfMap(map){
  let bn = 0;
  for(const n of map.values()){ if(n > bn) bn = n; }
  if(bn === 0) return null;
  const keys = [];
  for(const [k,n] of map){ if(n === bn) keys.push(k); }
  return { keys, n:bn };
}

async function renderSpeciesDetail(gid, game, speciesId, myId){
  const host = document.getElementById('speciesModalBody'); if(!host) return;
  const [{ data: sp, error }, { data: cs }, { data: mem }] = await Promise.all([
    sb.from('species').select('id, name, points, status, big_fish_threshold, catalog_key, image_path, description').eq('id', speciesId).single(),
    sb.from('catches').select('user_id, location, bait, caught_at, time_manual, status').eq('species_id', speciesId).eq('status','approved'),
    sb.from('game_members').select('user_id, display_name').eq('game_id', gid)
  ]);
  if(error || !sp){ host.innerHTML = '<div class="muted">Species not found.</div>'; return; }
  const isOwner = game.owner_id === myId;
  const catches = cs || [];

  // Angler display names (game display_name overrides the profile).
  const nameByUser = {};
  (mem||[]).forEach(m=>{ if(m.display_name) nameByUser[m.user_id] = m.display_name; });
  const profs = await fetchProfiles([...new Set(catches.map(c=>c.user_id))]);
  const anglerName = (uid)=> nameByUser[uid] || profs[uid]?.display_name || profs[uid]?.username || 'Someone';

  // Tally the game-scoped stats over approved catches of this species.
  const byUser=new Map(), byLoc=new Map(), byMonth=new Map(), byHour=new Map(), byBait=new Map();
  for(const c of catches){
    byUser.set(c.user_id, (byUser.get(c.user_id)||0)+1);
    const loc = (c.location||'').trim(); if(loc) byLoc.set(loc, (byLoc.get(loc)||0)+1);
    const bait = (c.bait||'').trim();    if(bait) byBait.set(bait, (byBait.get(bait)||0)+1);
    if(c.caught_at){
      const d = new Date(c.caught_at);
      byMonth.set(monthName(d), (byMonth.get(monthName(d))||0)+1);
      if(!c.time_manual){ const h = roundedHourLabel(d); byHour.set(h, (byHour.get(h)||0)+1); }  // only real timestamps
    }
  }
  const total = catches.length;
  const topUser=topOfMap(byUser), topLoc=topOfMap(byLoc), topMonth=topOfMap(byMonth), topHour=topOfMap(byHour), topBait=topOfMap(byBait);

  const dash = '<span class="muted">—</span>';
  const statRow = (icon,label,val)=>
    `<div class="species-stat"><span class="species-stat-ico">${icon}</span>` +
    `<span class="species-stat-label">${label}</span><span class="species-stat-val">${val}</span></div>`;
  // Show every tied winner: "A, B (2 each)" on a tie, "A (2)" for a single one.
  // `label` maps a raw key to its (HTML-safe) display text.
  const fmtTop = (top, label)=>{
    if(!top) return dash;
    const names = top.keys.map(label).sort((a,b)=> a.localeCompare(b));
    const suffix = names.length > 1 ? `${top.n} each` : `${top.n}`;
    return `${names.join(', ')} <span class="muted">(${suffix})</span>`;
  };
  const statsHTML = total===0
    ? '<div class="muted small" style="margin:12px 0;">No catches of this fish in this game yet.</div>'
    : `<div class="species-stats-grid">` +
        statRow('🏆','Top angler',    fmtTop(topUser,   uid => esc(anglerName(uid)))) +
        statRow('📍','Caught most at', fmtTop(topLoc,   esc)) +
        statRow('🗓️','Best month', fmtTop(topMonth, k => k)) +
        statRow('🕐','Best time',     fmtTop(topHour,  k => k)) +
        statRow('🎣','Top bait/lure', fmtTop(topBait,  esc)) +
      `</div>`;

  const savedDesc = (sp.description || '').trim();
  const desc = savedDesc || catalogDesc(sp.catalog_key);
  const descHTML = desc
    ? `<p class="species-desc">${esc(desc)}</p>`
    : `<p class="muted small" style="margin:8px 0 0;">No description yet.${isOwner ? ' Add one below.' : ''}</p>`;

  // Owner sees editable name/points/big-fish; everyone else sees them static.
  const metaHTML = isOwner
    ? `<input class="species-name-input" data-sp-name value="${esc(sp.name)}" aria-label="Species name"/>
       <div class="row" style="gap:10px; align-items:center; flex-wrap:wrap; margin-top:8px;">
         <label class="muted small" style="flex-direction:row; gap:4px; align-items:center;">pts
           <input type="number" step="1" data-sp-points value="${sp.points}" style="width:76px;"/></label>
         <label class="muted small" style="flex-direction:row; gap:4px; align-items:center;">big fish ≥
           <input type="number" step="0.1" data-sp-bigfish value="${sp.big_fish_threshold ?? ''}" placeholder="default" style="width:84px;"/></label>
       </div>`
    : `<h2 class="species-modal-name">${esc(sp.name)}</h2>
       <div class="bounty-chip">${sp.points} pts</div>`;

  // Owner art controls (catalog pick or custom upload) sit under the image.
  const artEditHTML = isOwner
    ? `<div class="species-art-edit">
         <select data-sp-catalog class="small">${catalogOptionsHTML(sp.catalog_key, 'Custom / no catalog')}</select>
         <label class="btn btn-ghost small" style="margin:0;">Upload<input type="file" accept="image/*" hidden data-sp-artfile/></label>
       </div>`
    : '';

  host.innerHTML =
    `<div class="species-modal-head">
       <div>
         <div class="species-modal-img">${speciesArtHTML(sp)}</div>
         ${artEditHTML}
       </div>
       <div class="species-modal-meta">
         ${metaHTML}
         <div class="muted small" style="margin-top:6px;">${total} catch${total===1?'':'es'} in this game</div>
       </div>
     </div>
     ${statsHTML}
     <details class="species-info" open>
       <summary class="species-summary">Info</summary>
       <div id="speciesDescWrap">${descHTML}</div>
       ${isOwner ? `<div id="speciesDescEditRow" style="margin-top:10px;"><button type="button" class="btn btn-ghost small" id="speciesDescEdit">${desc ? 'Edit description' : 'Add description'}</button></div>` : ''}
     </details>
     ${isOwner ? `<div class="species-owner-danger"><button type="button" class="btn btn-danger small" data-sp-remove>Remove species</button></div>` : ''}`;

  if(!isOwner) return;

  // ---- Owner inline auto-save: each field saves on change ----
  const markDirty = ()=>{ _speciesModalDirty = true; };

  host.querySelector('[data-sp-name]')?.addEventListener('change', async (e)=>{
    const val = e.target.value.trim();
    if(!val || val === sp.name){ e.target.value = sp.name; return; }
    const { error: upErr } = await sb.from('species').update({ name: val }).eq('id', speciesId);
    if(upErr){
      e.target.value = sp.name;
      showBanner(upErr.code==='23505' ? `A species named "${val}" already exists in this game.` : 'Could not rename: '+upErr.message, true);
      return;
    }
    sp.name = val; markDirty(); showBanner('Name saved.');
  });

  host.querySelector('[data-sp-points]')?.addEventListener('change', async (e)=>{
    const v = parseInt(e.target.value, 10);
    if(!Number.isFinite(v)){ e.target.value = sp.points; return; }
    if(v === sp.points) return;
    const { error: upErr } = await sb.from('species').update({ points: v }).eq('id', speciesId);
    if(upErr){ e.target.value = sp.points; showBanner('Could not save points: '+upErr.message, true); return; }
    sp.points = v; markDirty(); showBanner('Points saved.');
  });

  host.querySelector('[data-sp-bigfish]')?.addEventListener('change', async (e)=>{
    const raw = e.target.value.trim();
    const v = raw === '' ? null : (Number.isFinite(parseFloat(raw)) ? parseFloat(raw) : null);
    const cur = sp.big_fish_threshold == null ? null : Number(sp.big_fish_threshold);
    if(v === cur) return;
    const { error: upErr } = await sb.from('species').update({ big_fish_threshold: v }).eq('id', speciesId);
    if(upErr){ e.target.value = sp.big_fish_threshold ?? ''; showBanner('Could not save threshold: '+upErr.message, true); return; }
    sp.big_fish_threshold = v; markDirty(); showBanner('Big-fish threshold saved.');
  });

  host.querySelector('[data-sp-catalog]')?.addEventListener('change', async (e)=>{
    const key = e.target.value || null;
    const patch = key ? { catalog_key:key, image_path:null } : { catalog_key:null };
    const { error: upErr } = await sb.from('species').update(patch).eq('id', speciesId);
    if(upErr){ showBanner('Could not update art: '+upErr.message, true); return; }
    Object.assign(sp, patch); markDirty();
    await renderSpeciesDetail(gid, game, speciesId, myId);   // reflect the new art
  });

  host.querySelector('[data-sp-artfile]')?.addEventListener('change', async (e)=>{
    const file = e.target.files && e.target.files[0]; if(!file) return;
    try{
      const path = await uploadSpeciesImage(gid, speciesId, file);
      const { error: upErr } = await sb.from('species').update({ image_path:path, catalog_key:null }).eq('id', speciesId);
      if(upErr){ showBanner('Could not save image: '+upErr.message, true); return; }
      sp.image_path = path; sp.catalog_key = null; markDirty(); showBanner('Image updated.');
      await renderSpeciesDetail(gid, game, speciesId, myId);
    }catch(err){ showBanner('Image upload failed: '+err.message, true); }
  });

  host.querySelector('[data-sp-remove]')?.addEventListener('click', async ()=>{
    const { count } = await sb.from('catches').select('id', { count:'exact', head:true }).eq('species_id', speciesId);
    const msg = count
      ? `Remove ${sp.name}? Its ${count} catch${count===1?'':'es'} will move to the Reassign pool (unscored until reassigned).`
      : `Remove ${sp.name}? It has no catches and will be deleted.`;
    if(!confirm(msg)) return;
    const { error: delErr } = await sb.from('species').delete().eq('id', speciesId);
    if(delErr){ showBanner('Could not remove species: '+delErr.message, true); return; }
    showBanner('Species removed.');
    _speciesModalDirty = true;   // closeSpeciesModal refreshes the grid
    closeSpeciesModal();
  });

  document.getElementById('speciesDescEdit')?.addEventListener('click', ()=>{
    const wrap = document.getElementById('speciesDescWrap');
    const editRow = document.getElementById('speciesDescEditRow');
    wrap.innerHTML = `<textarea id="speciesDescInput" rows="5" style="width:100%;" placeholder="Describe this fish…">${esc(savedDesc)}</textarea>`;
    editRow.innerHTML =
      `<button type="button" class="btn small" id="speciesDescSave">Save</button> ` +
      `<button type="button" class="btn btn-ghost small" id="speciesDescCancel">Cancel</button>`;
    document.getElementById('speciesDescCancel').addEventListener('click', ()=> renderSpeciesDetail(gid, game, speciesId, myId));
    document.getElementById('speciesDescSave').addEventListener('click', async ()=>{
      const btn = document.getElementById('speciesDescSave'); btn.disabled = true;
      const val = document.getElementById('speciesDescInput').value.trim();
      const { error: upErr } = await sb.from('species').update({ description: val || null }).eq('id', speciesId);
      if(upErr){ btn.disabled = false; showBanner('Could not save description: '+upErr.message, true); return; }
      showBanner('Description saved.');
      await renderSpeciesDetail(gid, game, speciesId, myId);
    });
  });
}

// ============================================================
// Add-species popup — CP-34
// The owner-only "+" tile in the collection grid opens this. Same form and
// logic as the (now-removed) "Add a species" section from Game Management:
// the name field with suggested-fish autocomplete, a points field, and an
// optional custom image. Reuses addSpecies() + initSpeciesArtPicker().
// ============================================================
const ADD_SPECIES_FORM_HTML =
  `<h2 style="margin:0 0 6px;">Add a species</h2>
   <p class="small" style="margin:0 0 12px;">Type a species name — matching suggested fish show up to pick from. No match (or no suggested pick) uses the default silhouette. Upload your own image to override the art. Points can be 0 or negative.</p>
   <div class="row" style="gap:10px; flex-wrap:wrap; align-items:flex-start;">
     <div class="species-art-pick">
       <div id="newSpeciesArt" class="fish-thumb"></div>
       <label class="btn btn-ghost small" style="margin:0;">Upload image
         <input id="newSpeciesImage" type="file" accept="image/*" hidden/>
       </label>
     </div>
     <div class="autocomplete" style="flex:1; min-width:200px;">
       <input id="newSpeciesName" type="text" placeholder="Species name" autocomplete="off"/>
       <div id="newSpeciesSuggest" class="autocomplete-list"></div>
     </div>
     <input id="newSpeciesCatalog" type="hidden"/>
     <label class="muted small" style="flex-direction:row; gap:4px; align-items:center;">pts
       <input id="newSpeciesPoints" type="number" step="1" value="0" style="width:90px;"/>
     </label>
   </div>
   <div class="row" style="margin-top:16px; justify-content:flex-end;">
     <button id="addSpeciesBtn" class="btn" type="button">Add species</button>
   </div>`;

function ensureAddSpeciesModal(){
  let ov = document.getElementById('addSpeciesModal');
  if(ov) return ov;
  ov = document.createElement('div');
  ov.id = 'addSpeciesModal'; ov.className = 'modal-overlay';
  ov.innerHTML =
    `<div class="modal-card" role="dialog" aria-modal="true" aria-label="Add a species">
       <button type="button" class="modal-close" aria-label="Close">✕</button>
       <div id="addSpeciesBody"></div>
     </div>`;
  document.body.appendChild(ov);
  ov.querySelector('.modal-close').addEventListener('click', closeAddSpeciesModal);
  ov.addEventListener('click', (e)=>{ if(e.target===ov) closeAddSpeciesModal(); });
  document.addEventListener('keydown', (e)=>{ if(e.key==='Escape' && ov.style.display==='flex') closeAddSpeciesModal(); });
  return ov;
}

function closeAddSpeciesModal(){
  const ov = document.getElementById('addSpeciesModal');
  if(ov) ov.style.display='none';
  document.body.classList.remove('modal-open');
}

function openAddSpeciesModal(gid){
  const ov = ensureAddSpeciesModal();
  // Fresh markup each open -> fresh form elements, so listeners never stack.
  document.getElementById('addSpeciesBody').innerHTML = ADD_SPECIES_FORM_HTML;
  ov.style.display = 'flex';
  document.body.classList.add('modal-open');
  initSpeciesArtPicker();
  const btn = document.getElementById('addSpeciesBtn');
  btn.addEventListener('click', async ()=>{
    btn.disabled = true;
    const ok = await addSpecies(gid);
    btn.disabled = false;
    if(ok){ closeAddSpeciesModal(); if(typeof _speciesCollectionRefresh === 'function') _speciesCollectionRefresh(); }
  });
  document.getElementById('newSpeciesName').focus();
}

// CP-16.5: catches-per-hour per player, counting only trips whose duration is
// at least min_trip_minutes (anti-banking) and the catches logged in them.
// Returns { userId -> catches/hour } for users with at least one qualifying trip.
function computeCatchRate(trips, catches, minMinutes){
  const min = Number(minMinutes) || 0;
  const qualTripUser = {};    // tripId -> user_id (qualifying trips only)
  const hoursByUser = {};     // user_id -> total qualifying hours
  for(const t of trips){
    if(!t.started_at || !t.ended_at) continue;
    const mins = (new Date(t.ended_at) - new Date(t.started_at)) / 60000;
    if(!(mins >= min) || mins <= 0) continue;
    qualTripUser[t.id] = t.user_id;
    hoursByUser[t.user_id] = (hoursByUser[t.user_id] || 0) + mins / 60;
  }
  const catchesByUser = {};
  for(const c of catches){
    if(!c.trip_id || !(c.trip_id in qualTripUser)) continue;
    if(c.status && c.status !== 'approved') continue;
    catchesByUser[c.user_id] = (catchesByUser[c.user_id] || 0) + 1;
  }
  const rate = {};
  for(const u in hoursByUser){
    if(hoursByUser[u] > 0) rate[u] = (catchesByUser[u] || 0) / hoursByUser[u];
  }
  return rate;
}

function renderLeaderboard(gid, game, memberIds, profilesMap, scores, memberNames={}, rateByUser={}){
  const host = document.getElementById('leaderboard'); if(!host) return;
  host.innerHTML='';
  const rows = memberIds.map(uid=>{
    const s = scores.perPlayer[uid] || { score:0, total:0, species:new Set(), biggest:null };
    return { uid, score:s.score, total:s.total, distinct:(s.species?s.species.size:0), biggest:s.biggest };
  });
  rows.sort((a,b)=> b.score - a.score ||
    (profilesMap[a.uid]?.username||'').localeCompare(profilesMap[b.uid]?.username||''));
  if(rows.length===0){ host.innerHTML='<div class="muted">No players yet.</div>'; return; }

  const LB_COLLAPSED = 3; // show only the top 3 until expanded
  const frag=document.createDocumentFragment();
  const extraRows=[];
  rows.forEach((r, i)=>{
    const p = profilesMap[r.uid] || {};
    const name = memberNames[r.uid] || p.display_name || p.username || '?';
    const extras=[];
    if(game.show_species_count) extras.push(`${r.distinct} species`);
    if(game.show_total_catches) extras.push(`${r.total} catches`);
    if(game.show_biggest_fish && r.biggest) extras.push(`biggest ${r.biggest.weight} ${game.weight_unit}`);
    if(game.show_catch_rate && rateByUser[r.uid] != null) extras.push(`${rateByUser[r.uid].toFixed(1)}/hr`);
    const row=document.createElement('div'); row.className='ex-row'; row.style.cursor='pointer';
    row.setAttribute('data-player', r.uid);
    if(i >= LB_COLLAPSED){ row.style.display='none'; extraRows.push(row); }
    row.innerHTML=`
      <div class="ex-left" style="align-items:center;">
        <div class="pill-value" style="width:28px; text-align:center;">${i+1}</div>
        <img class="ex-avatar" ${p.avatar_url?`src="${p.avatar_url}"`:''} alt=""/>
        <div>
          <div><strong>${esc(name)}</strong> <span class="muted">@${esc(p.username||'?')}</span></div>
          ${extras.length?`<div class="muted small">${extras.join(' \u00b7 ')}</div>`:''}
        </div>
      </div>
      <div class="bounty-chip" style="font-size:1rem;">${r.score} pts</div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  if(extraRows.length){
    const toggle=document.createElement('button');
    toggle.className='btn btn-ghost';
    toggle.style.cssText='width:100%; margin-top:8px;';
    toggle.textContent=`Show all (${rows.length})`;
    let expanded=false;
    toggle.addEventListener('click', ()=>{
      expanded=!expanded;
      extraRows.forEach(el=>{ el.style.display = expanded ? '' : 'none'; });
      toggle.textContent = expanded ? 'Show less' : `Show all (${rows.length})`;
    });
    host.appendChild(toggle);
  }

  host.onclick=(e)=>{
    const row=e.target.closest('[data-player]'); if(!row) return;
    location.href=`player.html?id=${gid}&user=${row.getAttribute('data-player')}`;
  };
}

const FEED_PAGE_SIZE = 5;

function renderPagination(current, total, onPage){
  const nav = document.createElement('div');
  nav.className = 'row';
  nav.style.cssText = 'gap:8px; justify-content:center; margin-top:12px;';
  const prev = document.createElement('button');
  prev.className = 'btn btn-ghost'; prev.textContent = '\u2190 Prev';
  prev.disabled = current === 0;
  prev.addEventListener('click', ()=> onPage(current - 1));
  const info = document.createElement('span');
  info.className = 'muted small'; info.style.alignSelf = 'center';
  info.textContent = `Page ${current + 1} of ${total}`;
  const next = document.createElement('button');
  next.className = 'btn btn-ghost'; next.textContent = 'Next \u2192';
  next.disabled = current >= total - 1;
  next.addEventListener('click', ()=> onPage(current + 1));
  nav.append(prev, info, next);
  return nav;
}

const FEED_COLS = 'id, user_id, weight, length, bait, location, caught_at, time_manual, status, species(id, name, points, status), catch_photos(url)';

function buildFeedRow(c, profilesMap, urlMap, challengeMap, scores, game, isViewer){
  const sp = c.species || {};
  const p = profilesMap[c.user_id] || {};
  const name = p.display_name || p.username || '?';
  const path = c.catch_photos?.[0]?.url;
  const url = path ? urlMap[path] : null;
  const label = catchLabel(c, sp, scores.breakdown[c.id]);
  const action = catchAction(c, challengeMap[c.id], isViewer);
  const parts=[];
  parts.push(c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA');
  if(c.length != null) parts.push(`${c.length} ${game.length_unit}`);
  const meta=parts.join(' \u00b7 ');
  const row=document.createElement('div'); row.className='ex-row'; row.style.cursor='pointer'; row.dataset.catch=c.id;
  row.innerHTML=`
    <div class="ex-left">
      ${url?`<img class="ex-avatar" style="width:64px;height:64px;" src="${url}" alt="catch"/>`:''}
      <div>
        <div><strong>${esc(sp.name||'?')}</strong> ${label}</div>
        <div class="muted small">${esc(name)}${meta?' \u00b7 '+meta:''}</div>
        <div class="muted small">${formatTime(c.caught_at)}</div>
      </div>
    </div>
    ${action?`<div class="row" style="gap:6px;">${action}</div>`:''}`;
  return row;
}

async function renderFeed(gid, game, scores, myId, page, isViewer){
  const host = document.getElementById('feed'); if(!host) return;
  host.innerHTML='<div class="muted">Loading\u2026</div>';

  const from = page * FEED_PAGE_SIZE;
  const to = from + FEED_PAGE_SIZE - 1;
  // CP-53: catches under an open challenge (status='challenged') are pinned above
  // the feed on page 0, so exclude them from the paginated list (no dupes, counts stay right).
  const [{ data: catches, count }, { data: pinnedData }] = await Promise.all([
    sb.from('catches').select(FEED_COLS, { count:'exact' })
      .eq('game_id', gid).neq('status','challenged')
      .order('caught_at', { ascending:false }).range(from, to),
    page === 0
      ? sb.from('catches').select(FEED_COLS)
          .eq('game_id', gid).eq('status','challenged')
          .order('caught_at', { ascending:false })
      : Promise.resolve({ data: [] })
  ]);

  const cs = catches || [];
  const pinned = pinnedData || [];
  if(cs.length === 0 && pinned.length === 0 && page === 0){ host.innerHTML='<div class="muted">No catches yet.</div>'; return; }

  const all = [...pinned, ...cs];
  const [profilesMap, challengeMap, urlMap] = await Promise.all([
    fetchProfiles(all.map(c=>c.user_id)),
    fetchChallengeMap(all.map(c=>c.id)),
    signedUrls(all.map(c=>c.catch_photos?.[0]?.url))
  ]);

  host.innerHTML='';
  const frag=document.createDocumentFragment();
  if(pinned.length){
    const head=document.createElement('div'); head.className='feed-pinned-head';
    head.textContent = `Under challenge (${pinned.length})`;
    frag.appendChild(head);
    pinned.forEach(c=>{
      const row = buildFeedRow(c, profilesMap, urlMap, challengeMap, scores, game, isViewer);
      row.classList.add('ex-row--challenged');
      frag.appendChild(row);
    });
    if(cs.length){ const div=document.createElement('div'); div.className='feed-divider'; frag.appendChild(div); }
  }
  cs.forEach(c=> frag.appendChild(buildFeedRow(c, profilesMap, urlMap, challengeMap, scores, game, isViewer)));
  host.appendChild(frag);

  const totalPages = Math.ceil((count||0) / FEED_PAGE_SIZE);
  if(totalPages > 1){
    host.appendChild(renderPagination(page, totalPages, p => renderFeed(gid, game, scores, myId, p, isViewer)));
  }

  host.onclick = async (e)=>{
    const voteBtn = e.target.closest('button[data-open-catch]');
    if(voteBtn){ await openCatchModal(gid, voteBtn.getAttribute('data-open-catch')); return; }
    if(e.target.closest('.btn')) return;
    const row = e.target.closest('[data-catch]');
    if(row) await openCatchModal(gid, row.getAttribute('data-catch'));
  };
}

// ============================================================
// Highlights carousels (CP-29, CP-31)
// ============================================================
function initCarousel(el){
  requestAnimationFrame(()=>{
    const origCards = [...el.querySelectorAll('.carousel-card')];
    if(!origCards.length) return;

    const C  = origCards[0].offsetWidth;
    const G  = 14;          // matches CSS gap
    const W  = el.clientWidth;
    const N  = origCards.length;
    const unit = C + G;
    const pad  = Math.max(0, Math.round((W - C) / 2));

    // Triple the cards so the middle set is the "real" one
    const before = origCards.map(c => c.cloneNode(true));
    const after  = origCards.map(c => c.cloneNode(true));
    el.innerHTML = '';
    el.style.paddingInline  = pad + 'px';
    el.style.scrollBehavior = 'auto';
    [...before, ...origCards, ...after].forEach(c => el.appendChild(c));

    // Jump to the first card of the middle set (instant, no animation)
    el.scrollLeft = N * unit;

    // Highlight the card closest to center
    const obs = new IntersectionObserver(entries=>{
      entries.forEach(e=> e.target.classList.toggle('active', e.intersectionRatio >= 0.5));
    }, { root: el, threshold: 0.5 });
    el.querySelectorAll('.carousel-card').forEach(c=> obs.observe(c));

    // After each snap settles, silently jump if we've scrolled into a clone set
    const loop = ()=>{
      const s  = el.scrollLeft;
      const idx = Math.round((s - 0) / unit); // which card is centered
      if(idx < N)         el.scrollLeft = s + N * unit;
      else if(idx >= 2*N) el.scrollLeft = s - N * unit;
    };

    if('onscrollend' in window){
      el.addEventListener('scrollend', loop, { passive: true });
    } else {
      // Safari fallback: debounce scroll
      let t;
      el.addEventListener('scroll', ()=>{ clearTimeout(t); t = setTimeout(loop, 200); }, { passive: true });
    }
  });
}
async function renderGameCarousel(gid, game, scoreCatches, scores){
  const host = document.getElementById('gameCarousel'); if(!host) return;
  const { breakdown } = scores;

  const tagMap = {};  // catchId -> string[]
  for(const c of scoreCatches){
    const b = breakdown[c.id]; if(!b) continue;
    if(b.firstCatch  > 0)  (tagMap[c.id] = tagMap[c.id]||[]).push('First');
    if(b.isCurrentRecord)  (tagMap[c.id] = tagMap[c.id]||[]).push('Record');
  }
  const highlightIds = Object.keys(tagMap);

  const [highlightRes, recentRes] = await Promise.all([
    highlightIds.length
      ? sb.from('catches').select('id, species(name), catch_photos(url)').in('id', highlightIds)
      : Promise.resolve({ data: [] }),
    sb.from('catches')
      .select('id, species(name), catch_photos(url)')
      .eq('game_id', gid).eq('status', 'approved')
      .order('caught_at', { ascending: false })
      .limit(30)
  ]);

  const photoData = {};
  (highlightRes.data||[]).forEach(c=>{ photoData[c.id]=c; });

  let recentAdded = 0;
  const recentOrder = [];   // ids tagged "Recent", most-recent first
  for(const c of (recentRes.data||[])){
    if(recentAdded >= 5) break;
    if(!(c.catch_photos||[]).length) continue;
    if(!photoData[c.id]) photoData[c.id] = c;
    if(!tagMap[c.id]){ tagMap[c.id] = ['Recent']; recentOrder.push(c.id); recentAdded++; }
  }

  // Lead with the 5 most recent catches, then the First/Record highlights.
  const orderedIds = [...recentOrder, ...highlightIds];
  const items = orderedIds.map(id=>{
    const c = photoData[id]||{};
    const photo = (c.catch_photos||[])[0]?.url||null;
    return { id, tags: tagMap[id], photo, species: c.species?.name||'?' };
  }).filter(i=>i.photo);

  if(!items.length){ host.innerHTML=''; return; }

  const urlMap = await signedUrls(items.map(i=>i.photo));

  const cards = items.map(item=>{
    const url = urlMap[item.photo]||'';
    const t = item.tags;
    const label = t.length>1    ? `${t.join(' & ')} – ${item.species}`
                : t[0]==='Recent' ? item.species
                :                   `${t[0]} – ${item.species}`;
    return `<div class="carousel-card" data-catch="${item.id}">
      ${url?`<img src="${url}" alt=""/>`:''}
      <div class="carousel-label">${esc(label)}</div>
    </div>`;
  }).join('');

  host.style.cssText = 'max-width:510px; margin:12px auto;';
  host.innerHTML = `<div class="carousel">${cards}</div>`;
  const cr = host.querySelector('.carousel');
  cr.addEventListener('click', e=>{
    const card = e.target.closest('[data-catch]');
    if(card) openCatchModal(gid, card.dataset.catch);
  });
  initCarousel(cr);
}

// CP-39: the photo wheel shows only this player's favorited catches, falling
// back to their most recent catches (with photos) so it's never blank.
async function renderPlayerCarousel(gid, game, targetId){
  const host = document.getElementById('plCarousel'); if(!host) return;

  const hasPhoto = c => !!(c.catch_photos||[])[0]?.url;
  const { data: favs } = await sb.from('catches')
    .select('id, caught_at, species(name), catch_photos(url)')
    .eq('game_id', gid).eq('user_id', targetId).eq('is_favorite', true)
    .order('caught_at', { ascending: false });

  let items = (favs||[]).filter(hasPhoto);
  let isFallback = false;
  if(!items.length){
    const { data: recent } = await sb.from('catches')
      .select('id, caught_at, species(name), catch_photos(url)')
      .eq('game_id', gid).eq('user_id', targetId)
      .order('caught_at', { ascending: false }).limit(12);
    items = (recent||[]).filter(hasPhoto).slice(0, 6);
    isFallback = true;
  }

  if(!items.length){ host.innerHTML=''; return; }

  const urlMap = await signedUrls(items.map(c=>(c.catch_photos||[])[0].url));
  const cards = items.map(c=>{
    const url = urlMap[(c.catch_photos||[])[0].url] || '';
    const label = (isFallback ? '' : '★ ') + (c.species?.name || '?');
    return `<div class="carousel-card" data-catch="${c.id}">
      ${url?`<img src="${url}" alt=""/>`:''}
      <div class="carousel-label">${esc(label)}</div>
    </div>`;
  }).join('');

  host.style.cssText = 'max-width:510px; margin:12px auto;';
  host.innerHTML = `<div class="carousel">${cards}</div>`;
  const cr2 = host.querySelector('.carousel');
  cr2.addEventListener('click', e=>{
    const card = e.target.closest('[data-catch]');
    if(card) openCatchModal(gid, card.dataset.catch);
  });
  initCarousel(cr2);
}

// ============================================================
// Player stats page
// ============================================================
async function initPlayer(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'plName', userId:'plUser', avatarId:'plAvatar' });

  const qs = new URLSearchParams(location.search);
  const gid = qs.get('id'); const targetId = qs.get('user');
  if(!gid || !targetId){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  if(!(await isMember(gid, profile.id))){ showBanner('You are not a member of this game.', true); return; }

  document.getElementById('plBack').href = `game.html?id=${gid}`;

  // Lightweight scoring query \u2014 all catches, no photos (include name for filter dropdown)
  const [{ data: scoreCatches }, profMap, { data: memRow }] = await Promise.all([
    sb.from('catches')
      .select('id, user_id, weight, caught_at, time_manual, status, species(id, name, status, points, big_fish_threshold)')
      .eq('game_id', gid),
    fetchProfiles([targetId]),
    sb.from('game_members').select('display_name').eq('game_id', gid).eq('user_id', targetId).maybeSingle()
  ]);
  const prof = profMap[targetId] || {};
  const scores = computeGameScores(game, scoreCatches||[]);

  document.getElementById('plTitle').textContent  = memRow?.display_name || prof.display_name || prof.username || 'Player';
  document.getElementById('plHandle').textContent = '@'+(prof.username || '?');
  const av = document.getElementById('plBigAvatar'); if(av && prof.avatar_url) av.src = prof.avatar_url;

  const s = scores.perPlayer[targetId] || { score:0, total:0, species:new Set(), biggest:null };
  document.getElementById('plScore').textContent   = s.score;
  document.getElementById('plSpecies').textContent = s.species ? s.species.size : 0;
  document.getElementById('plTotal').textContent   = s.total;
  document.getElementById('plBiggest').textContent = s.biggest
    ? `${s.biggest.weight} ${game.weight_unit}${s.biggest.species?' ('+s.biggest.species+')':''}`
    : '\u2014';

  // Populate species filter from this player's unique species
  const speciesSel = document.getElementById('plFilterSpecies');
  if(speciesSel){
    const playerSpecies = [...new Map(
      (scoreCatches||[]).filter(c=>c.user_id===targetId && c.species)
        .map(c=>[c.species.id, c.species])
    ).values()].sort((a,b)=>a.name.localeCompare(b.name));
    speciesSel.innerHTML = '<option value="">All species</option>' +
      playerSpecies.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('');
  }

  // CP-24: bait/location typeahead suggestions from this player's own catches
  const sugg = await fetchFieldSuggestions(gid, targetId);
  fillDatalist('plBaitOptions', sugg.baits);
  fillDatalist('plLocationOptions', sugg.locations);

  const isSelf = targetId === profile.id;
  const submitLink = document.getElementById('plSubmitLink');
  if(submitLink){ if(isSelf){ submitLink.href=`catch-submit.html?id=${gid}`; submitLink.style.display=''; } }
  if(isSelf && qs.get('pending')==='1'){
    showBanner('Catch submitted. The species is awaiting pricing by the owner; it will count once priced.');
  }

  const rerender = (page)=> renderPlayerCatches(gid, game, scores, targetId, profile.id, page, isSelf);
  _catchModalRefresh = ()=> rerender(0);   // CP-23: refresh list after a catch-modal action

  // CP-22: calendar filter (alongside the dropdown filters)
  const calHost = document.getElementById('plCalendar');
  if(calHost){
    const counts = new Map();
    (scoreCatches||[]).forEach(c=>{
      if(c.user_id!==targetId || !c.caught_at) return;
      const dt = new Date(c.caught_at);
      const key = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
      counts.set(key, (counts.get(key)||0)+1);
    });
    // open on the most recent month that has catches, else the current month
    const keys = [...counts.keys()].sort();
    let calYear, calMonth;
    if(keys.length){ const [y,m] = keys[keys.length-1].split('-').map(Number); calYear=y; calMonth=m-1; }
    else { const now=new Date(); calYear=now.getFullYear(); calMonth=now.getMonth(); }
    let selectedDate = null;
    calHost.dataset.selected = '';
    const drawCal = ()=> renderCalendar('plCalendar', calYear, calMonth, counts, selectedDate);
    drawCal();
    calHost.addEventListener('click', (e)=>{
      const nav = e.target.closest('[data-nav]');
      if(nav){
        calMonth += Number(nav.dataset.nav);
        if(calMonth<0){ calMonth=11; calYear--; }
        if(calMonth>11){ calMonth=0; calYear++; }
        drawCal(); return;
      }
      const day = e.target.closest('[data-date]');
      if(day && !day.disabled){
        selectedDate = (selectedDate===day.dataset.date) ? null : day.dataset.date;
        calHost.dataset.selected = selectedDate || '';
        drawCal();
        rerender(0);
      }
    });
    calHost._clear = ()=>{ selectedDate=null; calHost.dataset.selected=''; drawCal(); };
  }

  speciesSel?.addEventListener('change', ()=> rerender(0));
  document.getElementById('plFilterBait')?.addEventListener('input', ()=> rerender(0));
  document.getElementById('plFilterLocation')?.addEventListener('input', ()=> rerender(0));
  document.getElementById('plFilterSort')?.addEventListener('change', ()=> rerender(0));
  document.getElementById('plFilterClear')?.addEventListener('click', ()=>{
    if(speciesSel) speciesSel.value='';
    const b=document.getElementById('plFilterBait'); if(b) b.value='';
    const l=document.getElementById('plFilterLocation'); if(l) l.value='';
    const so=document.getElementById('plFilterSort'); if(so) so.value='date';
    calHost?._clear?.();
    rerender(0);
  });

  renderSpeciesCollection('plStats', gid, scoreCatches||[], targetId);
  renderPlayerTrips(gid, targetId);
  await Promise.all([
    renderPlayerCarousel(gid, game, targetId),
    rerender(0)
  ]);
}

// CP-16.4: humanize a minute count -> "2h 15m" / "45m" / "0m"
function formatDuration(mins){
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h}h ${r}m` : `${r}m`;
}

// CP-16.4: collapsible list of a player's ended trips on the player page.
async function renderPlayerTrips(gid, targetId){
  const host = document.getElementById('plTrips'); if(!host) return;
  const panel = document.getElementById('plTripsPanel');
  const summary = document.getElementById('plTripsSummary');
  const { data: trips } = await sb.from('trips')
    .select('id, name, location, started_at, ended_at, catches(count)')
    .eq('game_id', gid).eq('user_id', targetId).eq('status', 'ended')
    .order('started_at', { ascending: false });
  const ts = trips || [];
  if(panel) panel.style.display = ts.length ? '' : 'none';
  if(!ts.length){ host.innerHTML = ''; return; }
  host.innerHTML = ts.map(t=>{
    const n = t.catches?.[0]?.count ?? 0;
    const dur = (t.started_at && t.ended_at)
      ? formatDuration((new Date(t.ended_at) - new Date(t.started_at)) / 60000) : '';
    return `<a class="ex-row" style="cursor:pointer; text-decoration:none; color:inherit;" href="trip-view.html?id=${gid}&trip=${t.id}">
      <div class="ex-left"><div>
        <div><strong>${esc(t.name || 'Unnamed trip')}</strong></div>
        <div class="muted small">${formatTime(t.started_at)}${t.location ? ' · '+esc(t.location) : ''}</div>
      </div></div>
      <div class="muted small" style="text-align:right;">${n} catch${n===1?'':'es'}${dur ? '<br>'+dur : ''}</div>
    </a>`;
  }).join('');
  if(panel && summary){
    const setLabel = ()=>{ summary.textContent = `${panel.open ? 'Hide' : 'Show'} trips (${ts.length})`; };
    setLabel();
    panel.ontoggle = setLabel;
  }
}

// CP-22: month calendar for a player's catches. `counts` maps 'YYYY-MM-DD'
// (local) -> number of catches; only days with catches are selectable, each
// carrying a count badge. Selected day is highlighted.
function renderCalendar(hostId, year, month, counts, selected){
  const host = document.getElementById(hostId); if(!host) return;
  const first = new Date(year, month, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(year, month+1, 0).getDate();
  const title = first.toLocaleString(undefined, { month:'long', year:'numeric' });
  let cells = '';
  for(let i=0;i<startDow;i++) cells += '<div class="cal-cell cal-empty"></div>';
  for(let d=1; d<=daysInMonth; d++){
    const key = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const n = counts.get(key) || 0;
    const cls = ['cal-day'];
    if(n>0) cls.push('has-catch');
    if(key===selected) cls.push('selected');
    const badge = n>0 ? `<span class="cal-badge">${n}</span>` : '';
    cells += `<button type="button" class="${cls.join(' ')}" data-date="${key}"${n?'':' disabled'}>${d}${badge}</button>`;
  }
  const dow = ['Su','Mo','Tu','We','Th','Fr','Sa'].map(x=>`<span>${x}</span>`).join('');
  host.innerHTML =
    `<div class="cal-head">
       <button type="button" class="btn btn-ghost cal-nav" data-nav="-1">‹</button>
       <span class="cal-title">${title}</span>
       <button type="button" class="btn btn-ghost cal-nav" data-nav="1">›</button>
     </div>
     <div class="cal-dow">${dow}</div>
     <div class="cal-grid">${cells}</div>`;
}

async function renderPlayerCatches(gid, game, scores, targetId, myId, page, isSelf=false){
  const host = document.getElementById('plCatches'); if(!host) return;
  host.innerHTML='<div class="muted">Loading\u2026</div>';

  const from = page * FEED_PAGE_SIZE;
  const to = from + FEED_PAGE_SIZE - 1;
  const filterSpecies  = document.getElementById('plFilterSpecies')?.value || '';
  const filterBait     = (document.getElementById('plFilterBait')?.value || '').trim();
  const filterLocation = (document.getElementById('plFilterLocation')?.value || '').trim();
  const sortBy = document.getElementById('plFilterSort')?.value || 'date';
  const filterDate = document.getElementById('plCalendar')?.dataset.selected || ''; // CP-22

  let query = sb.from('catches')
    .select('id, user_id, weight, length, bait, location, caught_at, time_manual, status, is_favorite, species(id, name, points, status), catch_photos(url)', { count: 'exact' })
    .eq('game_id', gid).eq('user_id', targetId)
    .order(sortBy === 'weight' ? 'weight' : 'caught_at', { ascending: false, nullsFirst: false })
    .range(from, to);
  if(filterSpecies)  query = query.eq('species_id', filterSpecies);
  if(filterBait)     query = query.ilike('bait', `%${filterBait}%`);
  if(filterLocation) query = query.ilike('location', `%${filterLocation}%`);
  if(filterDate){    // CP-22: single-day window in local time [day, next day)
    const [y,mo,d] = filterDate.split('-').map(Number);
    query = query.gte('caught_at', new Date(y, mo-1, d).toISOString())
                 .lt('caught_at',  new Date(y, mo-1, d+1).toISOString());
  }

  const [catchResult, reqResult, appealResult] = await Promise.all([
    query,
    isSelf ? sb.from('species_requests').select('species_id, status').eq('game_id', gid).eq('requested_by', myId) : Promise.resolve({ data: [] }),
    isSelf ? sb.from('species_appeals').select('species_id').eq('game_id', gid).eq('appealed_by', myId) : Promise.resolve({ data: [] })
  ]);
  const { data: catches, count } = catchResult;
  const cs = catches || [];
  const reqStatus = {};
  (reqResult.data||[]).forEach(r=>{ reqStatus[r.species_id]=r.status; });
  const appealed = new Set((appealResult.data||[]).map(a=>a.species_id));

  const hasFilter = filterSpecies || filterBait || filterLocation || filterDate;
  if(cs.length === 0 && page === 0){
    host.innerHTML = `<div class="muted">${hasFilter ? 'No catches match the filter.' : 'No catches yet.'}</div>`;
    return;
  }

  const [challengeMap, urlMap] = await Promise.all([
    fetchChallengeMap(cs.map(c=>c.id)),
    signedUrls(cs.map(c=>c.catch_photos?.[0]?.url))
  ]);

  host.innerHTML='';
  const frag=document.createDocumentFragment();
  cs.forEach(c=>{
    const sp = c.species || {};
    const path = c.catch_photos?.[0]?.url; const url = path ? urlMap[path] : null;
    const label = catchLabel(c, sp, scores.breakdown[c.id]);
    const action = isSelf ? '' : catchAction(c, challengeMap[c.id], false);

    let selfCtl = '';
    if(isSelf){
      let valuationCtl = '';
      if(sp.status==='active' && sp.points===0 && c.status!=='rejected'){
        const st = reqStatus[sp.id];
        if(!st)                 valuationCtl = `<button class="btn btn-ghost" data-request="${sp.id}">Ask owner to value this fish</button>`;
        else if(st==='pending') valuationCtl = '<span class="muted">valuation requested</span>';
        else if(st==='denied')  valuationCtl = '<span class="muted">valuation denied</span>';
      }
      let appealCtl = '';
      if(sp.status==='rejected'){
        appealCtl = appealed.has(sp.id)
          ? '<span class="muted">appeal sent</span>'
          : `<button class="btn btn-ghost" data-appeal="${sp.id}">Appeal (once)</button>`;
      }
      const editLink = `<a class="btn btn-ghost" href="catch-edit.html?id=${gid}&catch=${c.id}">Edit</a>`;
      const favBtn = `<button class="btn btn-ghost" data-fav="${c.id}" data-on="${c.is_favorite?1:0}">${c.is_favorite?'★ Favorited':'☆ Favorite'}</button>`;
      selfCtl = [editLink, favBtn, valuationCtl, appealCtl].filter(Boolean).join(' ');
    }

    const parts=[];
    parts.push(c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA');
    if(c.length != null) parts.push(`${c.length} ${game.length_unit}`);
    if(c.bait)     parts.push(`on ${esc(c.bait)}`);
    if(c.location) parts.push(`at ${esc(c.location)}`);
    const meta=parts.join(' \u00b7 ');
    const row=document.createElement('div'); row.className='ex-row'; row.style.cursor='pointer'; row.dataset.catch=c.id;
    row.innerHTML=`
      <div class="ex-left">
        ${url?`<img class="ex-avatar" style="width:72px;height:72px;" src="${url}" alt="catch"/>`:''}
        <div>
          <div><strong>${esc(sp.name||'?')}</strong> ${label}</div>
          ${meta?`<div class="muted small">${meta}</div>`:''}
          <div class="muted small">${formatTime(c.caught_at)}</div>
          ${selfCtl?`<div style="margin-top:6px;">${selfCtl}</div>`:''}
        </div>
      </div>
      ${action?`<div class="row" style="gap:6px;">${action}</div>`:''}`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  const totalPages = Math.ceil((count||0) / FEED_PAGE_SIZE);
  if(totalPages > 1){
    host.appendChild(renderPagination(page, totalPages, p => renderPlayerCatches(gid, game, scores, targetId, myId, p, isSelf)));
  }

  host.onclick = async (e)=>{
    const favBtn = e.target.closest('button[data-fav]');
    const reqBtn = e.target.closest('button[data-request]');
    const appealBtn = e.target.closest('button[data-appeal]');
    if(favBtn){
      const cid = favBtn.getAttribute('data-fav');
      const next = favBtn.getAttribute('data-on') !== '1';
      favBtn.disabled = true;
      const { error } = await sb.from('catches').update({ is_favorite: next }).eq('id', cid);
      if(error){ favBtn.disabled=false; return showBanner('Could not update favorite: '+error.message, true); }
      await renderPlayerCatches(gid, game, scores, targetId, myId, page, isSelf);
      await renderPlayerCarousel(gid, game, targetId);
      return;
    }
    if(reqBtn){
      const sid = reqBtn.getAttribute('data-request');
      const { error } = await sb.from('species_requests').insert({ species_id: sid, game_id: gid, requested_by: myId, status:'pending' });
      if(error){ if(error.code==='23505') return showBanner('You already requested this one.', true); return showBanner('Could not send request: '+error.message, true); }
      showBanner('Request sent to the owner.');
      await renderPlayerCatches(gid, game, scores, targetId, myId, page, isSelf);
      return;
    }
    if(appealBtn){
      const sid = appealBtn.getAttribute('data-appeal');
      const ins = await sb.from('species_appeals').insert({ species_id: sid, game_id: gid, appealed_by: myId });
      if(ins.error){ if(ins.error.code==='23505') return showBanner('You already appealed this one.', true); return showBanner('Could not appeal: '+ins.error.message, true); }
      await sb.from('species').update({ status:'pending' }).eq('id', sid).eq('status','rejected');
      showBanner('Appeal sent. The owner will review it again.');
      await renderPlayerCatches(gid, game, scores, targetId, myId, page, isSelf);
      return;
    }
    const voteBtn = e.target.closest('button[data-open-catch]');
    if(voteBtn){ await openCatchModal(gid, voteBtn.getAttribute('data-open-catch')); return; }
    if(e.target.closest('.btn')) return;
    const row = e.target.closest('[data-catch]');
    if(row) await openCatchModal(gid, row.getAttribute('data-catch'));
  };
}

// ============================================================
// Owner settings page
// ============================================================

// CP-36: field descriptors for the two form tabs. [elementId, type, games-column]
const GAME_FIELDS = [
  ['setStatus',        'value',    'status'],
  ['setWeightRequired','checked',  'weight_required'],
  ['setWeightUnit',    'value',    'weight_unit'],
  ['setLengthRequired','checked',  'length_required'],
  ['setLengthUnit',    'value',    'length_unit'],
  ['setShowSpecies',   'checked',  'show_species_count'],
  ['setShowTotal',     'checked',  'show_total_catches'],
  ['setShowBiggest',   'checked',  'show_biggest_fish'],
  ['setShowCatchRate', 'checked',  'show_catch_rate'],
  ['setMinTripMinutes','intzero',  'min_trip_minutes'],
  ['setJoinCode',      'joincode', 'join_code'],
  ['setCodeVisible',   'checked',  'code_visible_to_members'],
];
const BONUS_FIELDS = [
  ['setFirstCatchEnabled','checked',  'first_catch_enabled'],
  ['setFirstCatch',       'int',      'first_catch_bonus'],
  ['setRecordEnabled',    'checked',  'record_enabled'],
  ['setRecordBonus',      'int',      'record_bonus'],
  ['setRecordMargin',     'float',    'record_margin'],
  ['setBigFishEnabled',   'checked',  'big_fish_enabled'],
  ['setBigFishBonus',     'int',      'big_fish_bonus'],
  ['setBigFishThreshold', 'floatnull','big_fish_threshold'],
];

function readField(id, type){
  const el = document.getElementById(id);
  if(type==='checked')  return el.checked;
  if(type==='int')    { const n = parseInt(el.value, 10);  return Number.isFinite(n) ? n : null; }
  if(type==='intzero'){ const n = parseInt(el.value, 10);  return Number.isFinite(n) && n > 0 ? n : 0; } // NOT NULL, floor 0
  if(type==='float')  { const n = parseFloat(el.value);    return Number.isFinite(n) ? n : null; }
  if(type==='floatnull'){ const v = el.value.trim(); if(!v) return null; const n = parseFloat(v); return Number.isFinite(n) ? n : null; }
  if(type==='joincode') return el.value.trim() || null;
  return el.value;
}
function writeField(id, type, val){
  const el = document.getElementById(id);
  if(type==='checked') el.checked = !!val;
  else el.value = (val == null ? '' : val);
}

function gameTabDirty(saved){
  return GAME_FIELDS.some(([id,t,col])=> readField(id,t) !== saved[col]);
}
function catchTabDirty(saved, savedPoints, savedThresholds, savedNames){
  if(BONUS_FIELDS.some(([id,t,col])=> readField(id,t) !== saved[col])) return true;
  const pointsDirty = [...document.querySelectorAll('input[data-points]')].some(inp=>{
    const v = parseInt(inp.value, 10);
    return Number.isFinite(v) && v !== savedPoints[inp.getAttribute('data-points')];
  });
  if(pointsDirty) return true;
  const namesDirty = [...document.querySelectorAll('input[data-name]')].some(inp=>
    inp.value.trim() !== savedNames[inp.getAttribute('data-name')]);
  if(namesDirty) return true;
  return [...document.querySelectorAll('input[data-bigfish]')].some(inp=>
    readThreshold(inp) !== savedThresholds[inp.getAttribute('data-bigfish')]);
}

async function saveGameTab(gid, saved){
  const update = {};
  GAME_FIELDS.forEach(([id,t,col])=>{ const v = readField(id,t); if(v !== saved[col]) update[col] = v; });
  if(!Object.keys(update).length) return true;
  const { error } = await sb.from('games').update(update).eq('id', gid);
  if(error){ showBanner('Could not save changes: '+error.message, true); return false; }
  Object.assign(saved, update);
  showBanner('Changes saved.');
  return true;
}

function readThreshold(inp){
  const v = inp.value.trim(); if(!v) return null;
  const n = parseFloat(v); return Number.isFinite(n) ? n : null;
}

async function saveCatchTab(gid, saved, savedPoints, savedThresholds, savedNames){
  // required numeric fields must parse; checkboxes and the nullable threshold are exempt
  for(const [id,t] of BONUS_FIELDS){
    if((t==='int' || t==='float') && readField(id,t) === null){
      return (showBanner('Bonus values must be numbers.', true), false);
    }
  }
  const update = {};
  BONUS_FIELDS.forEach(([id,t,col])=>{ const v = readField(id,t); if(v !== saved[col]) update[col] = v; });
  const nameChanges = [];
  document.querySelectorAll('input[data-name]').forEach(inp=>{
    const sid = inp.getAttribute('data-name');
    const v = inp.value.trim();
    if(v && v !== savedNames[sid]) nameChanges.push({ sid, name:v });
  });
  const pointChanges = [];
  document.querySelectorAll('input[data-points]').forEach(inp=>{
    const sid = inp.getAttribute('data-points');
    const v = parseInt(inp.value, 10);
    if(Number.isFinite(v) && v !== savedPoints[sid]) pointChanges.push({ sid, points:v });
  });
  const thresholdChanges = [];
  document.querySelectorAll('input[data-bigfish]').forEach(inp=>{
    const sid = inp.getAttribute('data-bigfish');
    const v = readThreshold(inp);
    if(v !== savedThresholds[sid]) thresholdChanges.push({ sid, threshold:v });
  });
  if(Object.keys(update).length){
    const { error } = await sb.from('games').update(update).eq('id', gid);
    if(error){ showBanner('Could not save bonus rules: '+error.message, true); return false; }
    Object.assign(saved, update);
  }
  for(const nc of nameChanges){
    const { error } = await sb.from('species').update({ name:nc.name }).eq('id', nc.sid);
    if(error){
      const msg = error.code==='23505' ? `Could not rename to "${nc.name}": a species with that name already exists.` : 'Could not save species name: '+error.message;
      showBanner(msg, true);
      return false;
    }
    savedNames[nc.sid] = nc.name;
  }
  for(const pc of pointChanges){
    const { error } = await sb.from('species').update({ points:pc.points }).eq('id', pc.sid);
    if(error){ showBanner('Could not save species points: '+error.message, true); return false; }
    savedPoints[pc.sid] = pc.points;
  }
  for(const tc of thresholdChanges){
    const { error } = await sb.from('species').update({ big_fish_threshold:tc.threshold }).eq('id', tc.sid);
    if(error){ showBanner('Could not save big-fish threshold: '+error.message, true); return false; }
    savedThresholds[tc.sid] = tc.threshold;
  }
  showBanner('Changes saved.');
  return true;
}

async function initGameSettings(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'gsName', userId:'gsUser', avatarId:'gsAvatar' });

  const gid = gameIdFromUrl();
  if(!gid){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  if(game.owner_id !== profile.id){ location.href=`game.html?id=${gid}`; return; }

  document.getElementById('gsBack').href = `game.html?id=${gid}`;
  document.getElementById('gsTitle').textContent = game.name + ' \u2014 settings';

  // ---- populate all form fields ----
  document.getElementById('setStatus').value           = game.status || 'active';
  document.getElementById('setWeightRequired').checked  = game.weight_required;
  document.getElementById('setWeightUnit').value        = game.weight_unit;
  document.getElementById('setLengthRequired').checked  = game.length_required;
  document.getElementById('setLengthUnit').value        = game.length_unit;
  document.getElementById('setShowSpecies').checked     = game.show_species_count;
  document.getElementById('setShowTotal').checked       = game.show_total_catches;
  document.getElementById('setShowBiggest').checked     = game.show_biggest_fish;
  document.getElementById('setShowCatchRate').checked   = !!game.show_catch_rate;
  document.getElementById('setMinTripMinutes').value    = game.min_trip_minutes ?? 0;
  document.getElementById('setJoinCode').value          = game.join_code || '';
  document.getElementById('setCodeVisible').checked     = !!game.code_visible_to_members;
  document.getElementById('setFirstCatchEnabled').checked = game.first_catch_enabled !== false;
  document.getElementById('setFirstCatch').value          = game.first_catch_bonus;
  document.getElementById('setRecordEnabled').checked     = game.record_enabled !== false;
  document.getElementById('setRecordBonus').value         = game.record_bonus;
  document.getElementById('setRecordMargin').value        = game.record_margin;
  document.getElementById('setBigFishEnabled').checked    = game.big_fish_enabled === true;
  document.getElementById('setBigFishBonus').value        = game.big_fish_bonus;
  document.getElementById('setBigFishThreshold').value    = game.big_fish_threshold ?? '';

  // ---- CP-36: one Save button per form tab, with dirty tracking ----
  const saved = {};
  [...GAME_FIELDS, ...BONUS_FIELDS].forEach(([id,t,col])=>{ saved[col] = readField(id,t); });
  let savedPoints = {};      // speciesId -> last-saved points
  let savedThresholds = {};  // speciesId -> last-saved big-fish threshold (or null)
  let savedNames = {};       // speciesId -> last-saved name

  const saveGameBtn  = document.getElementById('saveGameBtn');
  const saveCatchBtn = document.getElementById('saveCatchBtn');
  const refreshDirty = ()=>{
    saveGameBtn.disabled  = !gameTabDirty(saved);
    saveCatchBtn.disabled = !catchTabDirty(saved, savedPoints, savedThresholds, savedNames);
  };
  ['panel-game','panel-catch'].forEach(pid=>{
    const p = document.getElementById(pid);
    p.addEventListener('input',  refreshDirty);
    p.addEventListener('change', refreshDirty);
  });
  saveGameBtn.addEventListener('click',  async ()=>{ saveGameBtn.disabled = true;  await saveGameTab(gid, saved);                                              refreshDirty(); });
  saveCatchBtn.addEventListener('click', async ()=>{ saveCatchBtn.disabled = true; await saveCatchTab(gid, saved, savedPoints, savedThresholds, savedNames); refreshDirty(); });

  const afterSpeciesRender = (species)=>{
    savedPoints = {}; savedThresholds = {}; savedNames = {};
    species.forEach(s=>{
      savedPoints[s.id] = s.points;
      savedThresholds[s.id] = s.big_fish_threshold == null ? null : Number(s.big_fish_threshold);
      savedNames[s.id] = s.name;
    });
    refreshDirty();
  };
  // Adding species now happens from the game page's collection grid ("+" tile);
  // this editor just tunes points / big-fish thresholds for existing species.
  const refreshSpecies = ()=> renderSpeciesEditor(gid, afterSpeciesRender);

  // warn on tab switch / page leave with unsaved changes
  const anyDirty = ()=> gameTabDirty(saved) || catchTabDirty(saved, savedPoints, savedThresholds, savedNames);
  window.settingsCanLeaveTab = (cur)=>{
    const dirty = (cur==='game' && gameTabDirty(saved)) || (cur==='catch' && catchTabDirty(saved, savedPoints, savedThresholds, savedNames));
    if(!dirty) return true;
    if(!confirm('You have unsaved changes in this tab. Discard them?')) return false;
    [...GAME_FIELDS, ...BONUS_FIELDS].forEach(([id,t,col])=> writeField(id,t,saved[col]));
    refreshSpecies();
    refreshDirty();
    return true;
  };
  window.addEventListener('beforeunload', (e)=>{ if(anyDirty()){ e.preventDefault(); e.returnValue=''; } });

  await refreshSpecies();
  await renderPendingSpecies(gid);
  await renderValuationRequests(gid);
  await renderReassignCatches(gid, game);
  await renderPlayersTab(gid, game);

  // delete game
  const deleteConfirmInput = document.getElementById('deleteConfirmInput');
  const deleteGameBtn      = document.getElementById('deleteGameBtn');
  deleteConfirmInput.addEventListener('input', ()=>{
    deleteGameBtn.disabled = deleteConfirmInput.value.trim() !== game.name;
  });
  deleteGameBtn.addEventListener('click', async ()=>{
    if(deleteConfirmInput.value.trim() !== game.name) return;
    deleteGameBtn.disabled = true;
    deleteGameBtn.textContent = 'Deleting…';
    // clean up storage before deleting rows
    const { data: catches } = await sb.from('catches').select('id').eq('game_id', gid);
    if(catches?.length){
      const { data: photos } = await sb.from('catch_photos').select('url').in('catch_id', catches.map(c=>c.id));
      const paths = (photos||[]).map(p=>p.url).filter(Boolean);
      if(paths.length) await sb.storage.from('catch-photos').remove(paths);
    }
    const { error } = await sb.rpc('delete_game', { p_game_id: gid });
    if(error){
      deleteGameBtn.disabled = false;
      deleteGameBtn.textContent = 'Delete game permanently';
      showBanner('Could not delete: ' + error.message, true);
      return;
    }
    location.href = 'home.html';
  });

  // tabs + pending-decisions badge
  const pending = await countPendingDecisions(gid);
  applyAssignBadge(pending);
  setupSettingsTabs(pending);
}

// pending decisions = pending species (suggestions + appealed) + open valuation requests
async function countPendingDecisions(gid){
  const [sp, vr] = await Promise.all([
    sb.from('species').select('id', { count:'exact', head:true }).eq('game_id', gid).eq('status','pending'),
    sb.from('species_requests').select('id', { count:'exact', head:true }).eq('game_id', gid).eq('status','pending')
  ]);
  return (sp.count || 0) + (vr.count || 0);
}

function applyAssignBadge(n){
  const badge = document.getElementById('assignBadge');
  if(!badge) return;
  if(n > 0){ badge.textContent = n; badge.style.display=''; }
  else { badge.style.display='none'; }
  const empty = document.getElementById('assignEmpty');
  if(empty) empty.style.display = n > 0 ? 'none' : '';
}

function showSettingsTab(name){
  document.querySelectorAll('.tab').forEach(t=> t.classList.toggle('active', t.getAttribute('data-tab')===name));
  document.querySelectorAll('.tab-panel').forEach(p=> p.classList.toggle('active', p.id === 'panel-'+name));
}

function setupSettingsTabs(pending){
  document.querySelectorAll('.tab').forEach(t=>{
    t.addEventListener('click', ()=>{
      const cur  = document.querySelector('.tab.active')?.getAttribute('data-tab');
      const next = t.getAttribute('data-tab');
      // guard against leaving a form tab with unsaved changes (CP-36)
      if(cur && cur !== next && window.settingsCanLeaveTab && !window.settingsCanLeaveTab(cur)) return;
      showSettingsTab(next);
    });
  });
  // default: Catch Assignment if there are decisions waiting, else Game Settings
  showSettingsTab(pending > 0 ? 'assign' : 'game');
}

async function renderReassignCatches(gid, game){
  const host = document.getElementById('reassignList'); if(!host) return;
  host.innerHTML='<div class="muted">Loading\u2026</div>';

  // Load anglers + active species once; both are small and don't need pagination
  const [{ data: anglerRows }, { data: active }] = await Promise.all([
    sb.from('catches').select('user_id').eq('game_id', gid),
    sb.from('species').select('id, name').eq('game_id', gid).eq('status','active').order('name')
  ]);
  const anglerIds = [...new Set((anglerRows||[]).map(c=>c.user_id))];
  const nameMap = await fetchUsernames(anglerIds);
  const opts = (active||[]).map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const anglerOpts = '<option value="">All anglers</option>'
    + [...anglerIds].sort((a,b)=>(nameMap[a]||'').localeCompare(nameMap[b]||''))
      .map(uid=>`<option value="${uid}">@${esc(nameMap[uid]||'?')}</option>`).join('');

  host.innerHTML = `
    <div class="row" style="gap:8px; flex-wrap:wrap; margin-bottom:10px;">
      <select id="reassignAngler" style="flex:1; min-width:140px;">${anglerOpts}</select>
      <input id="reassignSearch" type="text" placeholder="Species, bait, location\u2026" style="flex:2; min-width:180px;"/>
      <button id="reassignClear" class="btn btn-ghost" type="button">Clear</button>
    </div>
    <div id="reassignRows" class="stack"></div>`;

  const rerender = (page)=> renderReassignRows(gid, game, nameMap, opts, page);
  document.getElementById('reassignAngler').addEventListener('change', ()=> rerender(0));
  document.getElementById('reassignSearch').addEventListener('input',  ()=> rerender(0));
  document.getElementById('reassignClear').addEventListener('click', ()=>{
    document.getElementById('reassignAngler').value='';
    document.getElementById('reassignSearch').value='';
    rerender(0);
  });

  await rerender(0);
}

async function renderReassignRows(gid, game, nameMap, opts, page){
  const listHost = document.getElementById('reassignRows'); if(!listHost) return;
  listHost.innerHTML='<div class="muted">Loading\u2026</div>';

  const filterAngler = document.getElementById('reassignAngler')?.value || '';
  const filterSearch = (document.getElementById('reassignSearch')?.value || '').trim();

  const from = page * FEED_PAGE_SIZE;
  const to   = from + FEED_PAGE_SIZE - 1;

  let query = sb.from('catches')
    .select('id, user_id, weight, length, bait, location, caught_at, species_id, species(id, name, status), catch_photos(url)', { count:'exact' })
    .eq('game_id', gid)
    .order('species_id', { ascending: true, nullsFirst: true })  // orphaned (no species) surface first
    .order('caught_at', { ascending: false })
    .range(from, to);

  if(filterAngler) query = query.eq('user_id', filterAngler);

  if(filterSearch){
    const { data: sp } = await sb.from('species').select('id').eq('game_id', gid).ilike('name', `%${filterSearch}%`);
    const spIds = (sp||[]).map(s=>s.id);
    const orParts = [`bait.ilike.%${filterSearch}%`, `location.ilike.%${filterSearch}%`];
    if(spIds.length) orParts.push(`species_id.in.(${spIds.join(',')})`);
    query = query.or(orParts.join(','));
  }

  const { data: catches, count } = await query;
  const cs = catches || [];
  const hasFilter = filterAngler || filterSearch;
  if(cs.length===0 && page===0){
    listHost.innerHTML=`<div class="muted">${hasFilter?'No catches match the filter.':'No catches yet.'}</div>`;
    return;
  }

  const urlMap = await signedUrls(cs.map(c=>c.catch_photos?.[0]?.url));
  listHost.innerHTML='';
  const frag=document.createDocumentFragment();
  cs.forEach(c=>{
    const sp = c.species;
    const orphaned = !sp;
    const rej = sp && sp.status==='rejected';
    const flag = orphaned ? '<span class="muted">(no species \u2014 needs reassignment)</span>'
               : rej      ? '<span class="muted">(rejected)</span>' : '';
    const path = c.catch_photos?.[0]?.url; const url = path ? urlMap[path] : null;
    const parts=[];
    parts.push(c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA');
    if(c.length != null) parts.push(`${c.length} ${game.length_unit}`);
    const meta = parts.join(' \u00b7 ');
    const row=document.createElement('div'); row.className='ex-row';
    row.innerHTML=`
      <div class="ex-left" style="flex:1;">
        ${url?`<img class="ex-avatar" style="width:64px;height:64px;" src="${url}" alt="catch"/>`:''}
        <div>
          <div><strong>${esc((sp&&sp.name)||'?')}</strong> ${flag}</div>
          <div class="muted small">@${esc(nameMap[c.user_id]||'?')}${meta?' \u00b7 '+meta:''}</div>
          <div class="muted small">${formatTime(c.caught_at)}</div>
        </div>
      </div>
      <div class="row" style="gap:8px;">
        <select data-reassign="${c.id}">
          <option value="">reassign to\u2026</option>
          ${opts}
          <option value="__remove__">\u2014 Remove from game</option>
        </select>
        <button class="btn" data-savereassign="${c.id}">Save</button>
      </div>`;
    frag.appendChild(row);
  });
  listHost.appendChild(frag);

  const totalPages = Math.ceil((count||0) / FEED_PAGE_SIZE);
  if(totalPages > 1){
    listHost.appendChild(renderPagination(page, totalPages, p=> renderReassignRows(gid, game, nameMap, opts, p)));
  }

  listHost.onclick = async (e)=>{
    const btn = e.target.closest('button[data-savereassign]'); if(!btn) return;
    const cid = btn.getAttribute('data-savereassign');
    const select = listHost.querySelector(`select[data-reassign="${cid}"]`);
    const newSid = select.value;
    if(!newSid) return showBanner('Pick a species to reassign to, or remove the catch.', true);
    if(newSid === '__remove__'){
      if(!confirm('Remove this catch from the game entirely? This deletes the catch and its photo and cannot be undone.')) return;
      btn.disabled = true;
      const { data: photos } = await sb.from('catch_photos').select('url').eq('catch_id', cid);
      const paths = (photos||[]).map(p=>p.url).filter(Boolean);
      if(paths.length) await sb.storage.from('catch-photos').remove(paths);
      const { error } = await sb.from('catches').delete().eq('id', cid);
      if(error){ btn.disabled=false; return showBanner('Could not remove catch: '+error.message, true); }
      showBanner('Catch removed from the game.');
      await renderReassignRows(gid, game, nameMap, opts, page);
      return;
    }
    const { error } = await sb.from('catches').update({ species_id:newSid }).eq('id', cid);
    if(error) return showBanner('Could not reassign: '+error.message, true);
    showBanner('Catch reassigned.');
    await renderReassignRows(gid, game, nameMap, opts, page);
  };
}

// CP-34: upload a custom species image to the public `species-images`
// bucket, keyed <gid>/<speciesId>. Mirrors uploadAvatar; returns the path.
async function uploadSpeciesImage(gid, speciesId, file){
  const compressed = await compressImage(file, 600, 0.85);
  const path = `${gid}/${speciesId}`;
  const up = await sb.storage.from('species-images').upload(path, compressed, {
    upsert:true, contentType: compressed.type || 'image/jpeg'
  });
  if(up.error) throw new Error(up.error.message);
  return path;
}

async function addSpecies(gid){
  const name = txt('newSpeciesName');
  const points = intVal('newSpeciesPoints', 0);
  if(!name){ showBanner('Enter a species name.', true); return false; }
  const fileInput = document.getElementById('newSpeciesImage');
  const file = fileInput && fileInput.files && fileInput.files[0];
  // A custom upload wins over a catalog pick; otherwise use the catalog key.
  const catSel = document.getElementById('newSpeciesCatalog');
  const catalog_key = (!file && catSel && catSel.value) ? catSel.value : null;

  const { data: row, error } = await sb.from('species')
    .insert({ game_id:gid, name, points, status:'active', catalog_key })
    .select('id').single();
  if(error){
    if(error.code==='23505') showBanner('A species with that name already exists in this game.', true);
    else showBanner('Could not add species: '+error.message, true);
    return false;
  }

  let msg = 'Added '+name+'.', isErr = false;
  if(file){
    try{
      const path = await uploadSpeciesImage(gid, row.id, file);
      const { error: upErr } = await sb.from('species').update({ image_path:path }).eq('id', row.id);
      if(upErr){ msg = 'Added '+name+', but its image could not be saved: '+upErr.message; isErr = true; }
    }catch(e){ msg = 'Added '+name+', but the image upload failed: '+e.message; isErr = true; }
  }
  resetSpeciesArtPicker();
  document.getElementById('newSpeciesPoints').value='0';
  showBanner(msg, isErr);
  return true;
}

// CP-34: image preview for the "Add a species" form, driven by the
// #newSpeciesCatalog dropdown (its value is the chosen suggested-fish key).
function updateNewSpeciesArt(){
  const host = document.getElementById('newSpeciesArt'); if(!host) return;
  const fileInput = document.getElementById('newSpeciesImage');
  const file = fileInput && fileInput.files && fileInput.files[0];
  if(file){ fileToDataURL(file).then(src=>{ host.innerHTML = `<img class="fish-art" src="${src}" alt=""/>`; }).catch(()=>{}); return; }
  const key = document.getElementById('newSpeciesCatalog')?.value || null;
  host.innerHTML = speciesArtHTML({ catalog_key: key });
}

function hideSpeciesSuggestions(){
  const box = document.getElementById('newSpeciesSuggest'); if(!box) return;
  box.innerHTML=''; box.style.display='none';
}

function resetSpeciesArtPicker(){
  const cat = document.getElementById('newSpeciesCatalog'); if(cat) cat.value='';
  const img = document.getElementById('newSpeciesImage');    if(img) img.value='';
  const nameInput = document.getElementById('newSpeciesName'); if(nameInput) nameInput.value='';
  hideSpeciesSuggestions();
  updateNewSpeciesArt();
}

// CP-34: single name field for the "Add a species" form. Suggested fish
// filter in as you type (substring match on name); typing a suggested fish's
// exact name — or clicking it in the list — auto-applies its art. Anything
// else (a custom name, or no match) uses the generic gold silhouette unless
// an image is uploaded, which always wins.
function initSpeciesArtPicker(){
  const cat = document.getElementById('newSpeciesCatalog'); if(!cat) return;
  const img = document.getElementById('newSpeciesImage');
  const nameInput = document.getElementById('newSpeciesName');
  const suggestBox = document.getElementById('newSpeciesSuggest');
  if(!nameInput || !suggestBox) return;

  const applyExactMatch = ()=>{
    const entry = exactCatalogMatch(nameInput.value);
    const key = entry ? entry.key : '';
    if(key !== cat.value){
      cat.value = key;
      if(key && img) img.value='';   // the suggested match drops any upload
    }
    updateNewSpeciesArt();
  };

  const renderSuggestions = ()=>{
    const matches = matchCatalogByName(nameInput.value);
    if(!matches.length){ hideSpeciesSuggestions(); return; }
    suggestBox.innerHTML = matches.map(f=>
      `<button type="button" class="autocomplete-item" data-key="${f.key}">${esc(f.name)}</button>`
    ).join('');
    suggestBox.style.display='block';
  };

  nameInput.addEventListener('input', ()=>{ renderSuggestions(); applyExactMatch(); });
  nameInput.addEventListener('focus', renderSuggestions);
  nameInput.addEventListener('blur', ()=> setTimeout(hideSpeciesSuggestions, 150));

  suggestBox.addEventListener('mousedown', (e)=>{
    const btn = e.target.closest('.autocomplete-item'); if(!btn) return;
    e.preventDefault();   // keep focus on the input so blur above can't race this click
    const entry = catalogByKey(btn.getAttribute('data-key'));
    if(entry){
      nameInput.value = entry.name;
      cat.value = entry.key;
      if(img) img.value='';
    }
    hideSpeciesSuggestions();
    updateNewSpeciesArt();
  });

  if(img) img.addEventListener('change', ()=>{
    if(img.files && img.files[0]) cat.value='';   // upload drops the suggested pick
    updateNewSpeciesArt();
  });
  updateNewSpeciesArt();
}

async function renderSpeciesEditor(gid, afterRender){
  const host = document.getElementById('speciesEditor'); if(!host) return;
  host.innerHTML='';
  const { data: species, error } = await sb.from('species')
    .select('id, name, points, status, big_fish_threshold, catalog_key, image_path').eq('game_id', gid).in('status', ['active','retired'])
    .order('status').order('name');
  if(error){ showBanner('Could not load species: '+error.message, true); return; }
  if(!species || species.length===0){
    host.innerHTML='<div class="muted">No species yet. Add one above.</div>';
    afterRender?.([]);
    return;
  }
  const frag=document.createDocumentFragment();
  species.forEach(s=>{
    const retired = s.status==='retired';
    const row=document.createElement('div'); row.className='ex-row';
    row.innerHTML = `
      <div class="ex-left" style="flex:1; align-items:center; flex-direction:row; gap:10px;">
        <div class="fish-thumb" data-thumb="${s.id}">${speciesArtHTML(s)}</div>
        <div class="stack" style="gap:4px;">
          ${retired
            ? `<div><strong>${esc(s.name)}</strong> <span class="muted">(retired)</span></div>`
            : `<input type="text" value="${esc(s.name)}" data-name="${s.id}" style="font-weight:700; min-width:140px;"/>`}
          ${retired ? '' : `<div class="row" style="gap:6px; align-items:center; flex-wrap:wrap;">
            <select data-catalog="${s.id}" class="small">${catalogOptionsHTML(s.catalog_key, 'Custom / no catalog')}</select>
            <label class="btn btn-ghost small" style="margin:0;">Upload<input type="file" accept="image/*" hidden data-artfile="${s.id}"/></label>
          </div>`}
        </div>
      </div>
      <div class="row" style="gap:8px; align-items:center;">
        <label class="muted small" style="flex-direction:row; gap:4px; align-items:center;">pts
          <input type="number" step="1" value="${s.points}" data-points="${s.id}" style="width:80px;" ${retired?'disabled':''}/>
        </label>
        <label class="muted small" style="flex-direction:row; gap:4px; align-items:center;">big fish ≥
          <input type="number" step="0.1" value="${s.big_fish_threshold ?? ''}" data-bigfish="${s.id}" placeholder="default" style="width:80px;" ${retired?'disabled':''}/>
        </label>
        ${retired
          ? `<button class="btn btn-ghost" data-unretire="${s.id}">Un-retire</button>`
          : `<button class="btn btn-danger" data-remove="${s.id}">Remove</button>`}
      </div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);
  afterRender?.(species);

  host.onclick = async (e)=>{
    const remove = e.target.closest('button[data-remove]');
    const unretire = e.target.closest('button[data-unretire]');
    if(remove){
      const id = remove.getAttribute('data-remove');
      const { count } = await sb.from('catches')
        .select('id', { count:'exact', head:true }).eq('species_id', id);
      const msg = count
        ? `Remove this species? Its ${count} catch${count===1?'':'es'} will move to the Reassign pool (unscored until reassigned).`
        : 'Remove this species? It has no catches and will be deleted.';
      if(!confirm(msg)) return;
      const { error } = await sb.from('species').delete().eq('id', id);
      if(error) return showBanner('Could not remove species: '+error.message, true);
      showBanner('Species removed.');
      await renderSpeciesEditor(gid, afterRender);
    } else if(unretire){
      const id = unretire.getAttribute('data-unretire');
      const { error } = await sb.from('species').update({ status:'active' }).eq('id', id);
      if(error) return showBanner('Could not un-retire: '+error.message, true);
      await renderSpeciesEditor(gid, afterRender);
    }
  };

  // CP-34: per-row art changes — pick a catalog fish or upload an image.
  // Thumbnails update in place so unsaved points/threshold edits survive.
  host.onchange = async (e)=>{
    const catSel  = e.target.closest('select[data-catalog]');
    const artFile = e.target.closest('input[data-artfile]');
    if(catSel){
      const id = catSel.getAttribute('data-catalog');
      const key = catSel.value || null;
      const patch = key ? { catalog_key:key, image_path:null } : { catalog_key:null };
      const { error } = await sb.from('species').update(patch).eq('id', id);
      if(error) return showBanner('Could not update art: '+error.message, true);
      if(key){
        const thumb = host.querySelector(`[data-thumb="${id}"]`);
        if(thumb) thumb.innerHTML = speciesArtHTML({ catalog_key:key });
      } else {
        await renderSpeciesEditor(gid, afterRender);   // show uploaded image / generic
      }
    } else if(artFile){
      const id = artFile.getAttribute('data-artfile');
      const file = artFile.files && artFile.files[0]; if(!file) return;
      try{
        const path = await uploadSpeciesImage(gid, id, file);
        const { error } = await sb.from('species').update({ image_path:path, catalog_key:null }).eq('id', id);
        if(error) return showBanner('Could not save image: '+error.message, true);
        const sel = host.querySelector(`select[data-catalog="${id}"]`); if(sel) sel.value='';
        const thumb = host.querySelector(`[data-thumb="${id}"]`);
        if(thumb){ const src = await fileToDataURL(file); thumb.innerHTML = `<img class="fish-art" src="${src}" alt=""/>`; }
        showBanner('Image updated.');
      }catch(err){ showBanner('Image upload failed: '+err.message, true); }
    }
  };
}

async function renderPendingSpecies(gid){
  const host = document.getElementById('pendingSpecies'); if(!host) return;
  host.innerHTML='';
  const section = document.getElementById('pendingSpeciesSection');
  const { data, error } = await sb.from('species')
    .select('id, name, suggested_by').eq('game_id', gid).eq('status','pending').order('created_at');
  if(error){ return; }
  if(!data || data.length===0){ if(section) section.style.display='none'; return; }
  if(section) section.style.display='';

  const nameMap = await fetchUsernames(data.map(d=>d.suggested_by));
  const frag=document.createDocumentFragment();
  data.forEach(s=>{
    const row=document.createElement('div'); row.className='ex-row';
    row.innerHTML=`
      <div style="flex:1; display:grid; gap:6px;">
        <input type="text" value="${esc(s.name)}" data-pending-name="${s.id}"/>
        <span class="muted small">suggested by @${esc(nameMap[s.suggested_by] || '?')}</span>
      </div>
      <div class="row" style="gap:8px; align-items:center;">
        <input type="number" step="1" value="0" data-pending-points="${s.id}" style="width:90px;"/>
        <button class="btn" data-approve-species="${s.id}">Approve</button>
        <button class="btn btn-danger" data-reject-species="${s.id}">Reject</button>
      </div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  host.onclick = async (e)=>{
    const ap = e.target.closest('button[data-approve-species]');
    const rj = e.target.closest('button[data-reject-species]');
    if(ap){
      const id = ap.getAttribute('data-approve-species');
      const nameInp = host.querySelector(`input[data-pending-name="${id}"]`);
      const ptsInp  = host.querySelector(`input[data-pending-points="${id}"]`);
      const name = nameInp.value.trim();
      const pts  = parseInt(ptsInp.value, 10);
      if(!name) return showBanner('Species name cannot be empty.', true);
      if(!Number.isFinite(pts)) return showBanner('Points must be a number.', true);
      const { data: existing } = await sb.from('species').select('name').eq('game_id', gid).eq('status','active');
      const taken = (existing||[]).map(s=>s.name.toLowerCase());
      if(taken.includes(name.toLowerCase())) return showBanner(`"${name}" already exists as an active species.`, true);
      const { error } = await sb.from('species').update({ name, points:pts, status:'active' }).eq('id', id);
      if(error) return showBanner('Could not approve: '+error.message, true);
      showBanner('Species approved.');
      await renderPendingSpecies(gid); await renderSpeciesEditor(gid);
    } else if(rj){
      const id = rj.getAttribute('data-reject-species');
      const { error } = await sb.from('species').update({ status:'rejected' }).eq('id', id);
      if(error) return showBanner('Could not reject: '+error.message, true);
      await renderPendingSpecies(gid);
    }
  };
}

async function renderValuationRequests(gid){
  const host = document.getElementById('valuationRequests'); if(!host) return;
  host.innerHTML='';
  const section = document.getElementById('valuationSection');
  const { data, error } = await sb.from('species_requests')
    .select('id, requested_by, species_id, species(name, points)')
    .eq('game_id', gid).eq('status','pending').order('created_at');
  if(error){ return; }
  if(!data || data.length===0){ if(section) section.style.display='none'; return; }
  if(section) section.style.display='';

  const nameMap = await fetchUsernames(data.map(d=>d.requested_by));
  const frag=document.createDocumentFragment();
  data.forEach(r=>{
    const cur = r.species?.points ?? 0;
    const row=document.createElement('div'); row.className='ex-row';
    row.innerHTML=`
      <div class="ex-left" style="flex:1; align-items:center;">
        <strong>${esc(r.species?.name || '?')}</strong>
        <span class="muted">currently ${cur} pts \u00b7 requested by @${esc(nameMap[r.requested_by] || '?')}</span>
      </div>
      <div class="row" style="gap:8px;">
        <input type="number" step="1" value="${cur}" data-req-points="${r.id}" style="width:90px;"/>
        <button class="btn" data-approve-req="${r.id}" data-species="${r.species_id}">Approve</button>
        <button class="btn btn-danger" data-deny-req="${r.id}">Deny</button>
      </div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  host.onclick = async (e)=>{
    const ap = e.target.closest('button[data-approve-req]');
    const dn = e.target.closest('button[data-deny-req]');
    if(ap){
      const reqId = ap.getAttribute('data-approve-req');
      const sid = ap.getAttribute('data-species');
      const inp = host.querySelector(`input[data-req-points="${reqId}"]`);
      const pts = parseInt(inp.value, 10);
      if(!Number.isFinite(pts)) return showBanner('Points must be a number.', true);
      const u1 = await sb.from('species').update({ points:pts, status:'active' }).eq('id', sid);
      if(u1.error) return showBanner('Could not set points: '+u1.error.message, true);
      const u2 = await sb.from('species_requests')
        .update({ status:'approved', resolved_at:new Date().toISOString() })
        .eq('species_id', sid).eq('status','pending');
      if(u2.error) return showBanner('Points set, but could not close requests: '+u2.error.message, true);
      showBanner('Approved and valued.');
      await renderValuationRequests(gid); await renderSpeciesEditor(gid);
    } else if(dn){
      const reqId = dn.getAttribute('data-deny-req');
      const { error } = await sb.from('species_requests')
        .update({ status:'denied', resolved_at:new Date().toISOString() }).eq('id', reqId);
      if(error) return showBanner('Could not deny: '+error.message, true);
      await renderValuationRequests(gid);
    }
  };
}

// ============================================================
// Owner: Players tab (CP-27)
// ============================================================
async function renderPlayersTab(gid, game){
  const host = document.getElementById('playersList'); if(!host) return;
  host.innerHTML = '<div class="muted">Loading…</div>';

  const { data: mems } = await sb.from('game_members')
    .select('user_id, role, display_name').eq('game_id', gid);
  const allIds = (mems||[]).map(m=>m.user_id);
  const profilesMap = await fetchProfiles(allIds);

  const rows = (mems||[]).filter(m=>m.user_id !== game.owner_id);
  if(!rows.length){ host.innerHTML='<div class="muted">No other members yet.</div>'; return; }

  host.innerHTML='';
  const frag = document.createDocumentFragment();
  rows.forEach(m=>{
    const p = profilesMap[m.user_id] || {};
    const displayName = m.display_name || p.display_name || p.username || '?';
    const row = document.createElement('div'); row.className='ex-row';
    row.innerHTML=`
      <div class="ex-left">
        <img class="ex-avatar" ${p.avatar_url?`src="${p.avatar_url}"`:''}  alt=""/>
        <div>
          <div><strong>${esc(displayName)}</strong> <span class="muted small">@${esc(p.username||'?')}</span></div>
          <div class="muted small">${m.role==='viewer'?'Viewer':'Player'}${m.display_name?` · in-game: ${esc(m.display_name)}`:''}</div>
        </div>
      </div>
      <div class="row" style="gap:6px;">
        <button class="btn btn-danger" data-remove="${m.user_id}">Remove</button>
      </div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  host.onclick = async (e)=>{
    const btn = e.target.closest('button[data-remove]');
    if(!btn) return;
    const uid = btn.getAttribute('data-remove');
    const p = profilesMap[uid] || {};
    const name = p.display_name || p.username || 'this player';
    if(!confirm(`Remove ${name} from the game? This deletes all their catches and photos.`)) return;
    btn.disabled = true;
    await removePlayer(gid, uid);
    await renderPlayersTab(gid, game);
  };
}

async function removePlayer(gid, userId){
  const { data: catches } = await sb.from('catches').select('id').eq('game_id', gid).eq('user_id', userId);
  const catchIds = (catches||[]).map(c=>c.id);
  if(catchIds.length){
    const { data: photos } = await sb.from('catch_photos').select('url').in('catch_id', catchIds);
    const paths = (photos||[]).map(p=>p.url).filter(Boolean);
    if(paths.length) await sb.storage.from('catch-photos').remove(paths);
    await sb.from('catches').delete().eq('game_id', gid).eq('user_id', userId);
  }
  const { error } = await sb.from('game_members').delete().eq('game_id', gid).eq('user_id', userId);
  if(error) showBanner('Could not remove player: '+error.message, true);
  else showBanner('Player removed.');
}

// A player sets/removes their own background photo for this game's pages.
// Immediate actions, own controls. Stored per member at game-backgrounds/<gid>/<uid>.jpg
// and on their game_members.background_url; applied by applyMemberBg on load.
function setupPlayerBackground(gid, userId, currentUrl){
  const input   = document.getElementById('psBgInput');
  const preview = document.getElementById('psBgPreview');
  const saveBtn = document.getElementById('psBgSaveBtn');
  const rmBtn   = document.getElementById('psBgRemoveBtn');
  if(!input || !saveBtn) return;

  const showPreview = (url)=>{
    if(url){ preview.src = url; preview.style.display=''; rmBtn.style.display=''; }
    else   { preview.removeAttribute('src'); preview.style.display='none'; rmBtn.style.display='none'; }
  };
  showPreview(currentUrl || null);

  input.addEventListener('change', async ()=>{
    const f = input.files[0]; if(!f) return;
    try{ preview.src = await fileToDataURL(f); preview.style.display=''; }catch{}
  });

  const path = `${gid}/${userId}.jpg`;
  saveBtn.addEventListener('click', async ()=>{
    const f = input.files[0];
    if(!f) return showBanner('Choose an image first.', true);
    saveBtn.disabled = true;
    const compressed = await compressImage(f, 1600, 0.82);
    const up = await sb.storage.from('game-backgrounds').upload(path, compressed, { upsert:true, contentType:'image/jpeg' });
    if(up.error){ saveBtn.disabled=false; return showBanner('Upload failed: '+up.error.message, true); }
    const { data } = sb.storage.from('game-backgrounds').getPublicUrl(path);
    const url = `${data.publicUrl}?t=${Date.now()}`;
    const { data: rows, error } = await sb.from('game_members').update({ background_url: url })
      .eq('game_id', gid).eq('user_id', userId).select('user_id');
    saveBtn.disabled = false;
    if(error) return showBanner('Could not save background: '+error.message, true);
    if(!rows || !rows.length) return showBanner("Could not save background — your membership row wasn't updated (permissions).", true);
    input.value = '';
    showPreview(url);
    showBanner('Background saved. It shows on your game pages.');
  });

  rmBtn.addEventListener('click', async ()=>{
    if(!confirm('Remove your game background photo?')) return;
    rmBtn.disabled = true;
    await sb.storage.from('game-backgrounds').remove([path]);
    const { data: rows, error } = await sb.from('game_members').update({ background_url: null })
      .eq('game_id', gid).eq('user_id', userId).select('user_id');
    rmBtn.disabled = false;
    if(error) return showBanner('Could not remove background: '+error.message, true);
    if(!rows || !rows.length) return showBanner("Could not remove background — nothing was updated (permissions).", true);
    input.value = '';
    showPreview(null);
    showBanner('Background removed.');
  });
}

// ============================================================
// Per-player in-game settings (CP-25)
// ============================================================
async function initPlayerSettings(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'psName', userId:'psUser', avatarId:'psAvatar' });

  const gid = gameIdFromUrl();
  if(!gid){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  const role = await getMemberRole(gid, profile.id);
  if(!role){ showBanner('You are not a member of this game.', true); return; }

  document.getElementById('psBack').href  = `game.html?id=${gid}`;
  document.getElementById('psTitle').textContent = `My Settings — ${game.name}`;

  const { data: mem } = await sb.from('game_members')
    .select('display_name, background_url').eq('game_id', gid).eq('user_id', profile.id).maybeSingle();
  const nameInput = document.getElementById('psDisplayName');
  if(nameInput) nameInput.value = mem?.display_name || '';

  // ---- Per-player game background photo (immediate upload/remove) ----
  setupPlayerBackground(gid, profile.id, mem?.background_url || null);

  document.getElementById('psSaveName').addEventListener('click', async ()=>{
    const val = nameInput?.value.trim() || null;
    const { data: rows, error } = await sb.from('game_members')
      .update({ display_name: val || null }).eq('game_id', gid).eq('user_id', profile.id).select('user_id');
    if(error) return showBanner('Could not save: '+error.message, true);
    if(!rows || !rows.length) return showBanner("Could not save — your membership row wasn't updated (permissions).", true);
    showBanner('In-game name saved.');
  });

  const leaveBtn = document.getElementById('psLeaveBtn');
  if(leaveBtn){
    if(game.owner_id === profile.id){
      leaveBtn.disabled = true;
      leaveBtn.title = "Owners can't leave their own game.";
      leaveBtn.textContent = 'Leave game (owner)';
    } else {
      leaveBtn.addEventListener('click', async ()=>{
        if(!confirm(`Leave "${game.name}"? Your catches will remain until the owner removes them.`)) return;
        leaveBtn.disabled = true;
        const { error } = await sb.from('game_members').delete().eq('game_id', gid).eq('user_id', profile.id);
        if(error){ leaveBtn.disabled=false; return showBanner('Could not leave: '+error.message, true); }
        location.href = 'home.html';
      });
    }
  }
}

// ============================================================
// Catch submission
// ============================================================
// CP-24: distinct non-empty bait & location values from a user's own catches in
// this game, used to populate <datalist> suggestions on submit + player filters.
async function fetchFieldSuggestions(gid, userId){
  const { data } = await sb.from('catches')
    .select('bait, location').eq('game_id', gid).eq('user_id', userId);
  const baits = new Set(), locations = new Set();
  (data||[]).forEach(c=>{
    const b = (c.bait||'').trim();     if(b) baits.add(b);
    const l = (c.location||'').trim(); if(l) locations.add(l);
  });
  const byName = (a,b)=>a.localeCompare(b);
  return { baits:[...baits].sort(byName), locations:[...locations].sort(byName) };
}

// Fill a <datalist> via DOM (option values set as properties — no HTML injection).
function fillDatalist(id, values){
  const dl = document.getElementById(id); if(!dl) return;
  dl.innerHTML = '';
  const frag = document.createDocumentFragment();
  values.forEach(v=>{ const o = document.createElement('option'); o.value = v; frag.appendChild(o); });
  dl.appendChild(frag);
}

async function initCatchSubmit(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'csName', userId:'csUser', avatarId:'csAvatar' });

  const gid = gameIdFromUrl();
  if(!gid){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  const role = await getMemberRole(gid, profile.id);
  if(!role){ showBanner('You are not a member of this game.', true); return; }
  if(role==='viewer'){ location.href=`game.html?id=${gid}`; return; }
  if((game.status || 'active') !== 'active'){ location.href=`game.html?id=${gid}`; return; }

  document.getElementById('csBack').href = `game.html?id=${gid}`;
  document.getElementById('csTitle').textContent = 'Submit a catch \u2014 ' + game.name;

  const wLabel = document.getElementById('weightLabel');
  const lLabel = document.getElementById('lengthLabel');
  if(wLabel) wLabel.textContent = `Weight${game.weight_required?' *':''}`;
  if(lLabel) lLabel.textContent = `Length${game.length_required?' *':''}`;

  const wUnitSel = document.getElementById('weightUnit');
  const lUnitSel = document.getElementById('lengthUnit');
  if(wUnitSel) wUnitSel.value = game.weight_unit;
  if(lUnitSel) lUnitSel.value = game.length_unit;

  const sel = document.getElementById('speciesSelect');
  const { data: species } = await sb.from('species')
    .select('id, name').eq('game_id', gid).eq('status','active').order('name');
  sel.innerHTML = '<option value="">Select a species\u2026</option>'
    + (species||[]).map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')
    + '<option value="__other__">Other (type a new one)\u2026</option>';

  const otherWrap = document.getElementById('otherWrap');
  sel.addEventListener('change', ()=>{ otherWrap.style.display = sel.value==='__other__' ? '' : 'none'; });

  previewAvatar('photo', 'photoPreview');

  // CP-24: suggest the angler's own past bait & location values in this game
  const sugg = await fetchFieldSuggestions(gid, profile.id);
  fillDatalist('baitOptions', sugg.baits);
  fillDatalist('locationOptions', sugg.locations);

  const catchTimeInput = document.getElementById('catchTime');
  const timeWarning = document.getElementById('timeWarning');
  if(catchTimeInput && timeWarning){
    catchTimeInput.addEventListener('change', ()=>{
      timeWarning.style.display = catchTimeInput.value ? '' : 'none';
    });
  }

  document.getElementById('catchForm').addEventListener('submit', (e)=>handleCatchSubmit(e, gid, game, profile.id));
}

async function resolveSpeciesId(gid, sel, otherName, myId){
  if(sel !== '__other__') return { id: sel };
  const name = (otherName||'').trim();
  if(!name) return { error: 'Type the species name.' };

  const { data: existing } = await sb.from('species')
    .select('id, status').eq('game_id', gid).ilike('name', name).maybeSingle();
  if(existing){
    if(existing.status==='active' || existing.status==='pending') return { id: existing.id, pending: existing.status==='pending' };
    return { error: `"${name}" was ${existing.status} by the owner and can't be used.` };
  }

  const { data: created, error } = await sb.from('species')
    .insert({ game_id: gid, name, points: 0, status: 'pending', suggested_by: myId })
    .select('id').single();
  if(error){
    if(error.code==='23505'){
      const { data: again } = await sb.from('species').select('id, status').eq('game_id', gid).ilike('name', name).maybeSingle();
      if(again && (again.status==='active'||again.status==='pending')) return { id: again.id, pending: again.status==='pending' };
      return { error: 'That species name is not available.' };
    }
    return { error: error.message };
  }
  return { id: created.id, pending: true };
}

function convertWeight(val, fromUnit, toUnit){
  // convert to lb first, then to target
  let lb;
  if(fromUnit==='lb')      lb = val;
  else if(fromUnit==='kg') lb = val * 2.2046226;
  else if(fromUnit==='oz') lb = val / 16;
  else                     lb = val;
  if(toUnit==='lb')  return Math.round(lb * 10000) / 10000;
  if(toUnit==='kg')  return Math.round((lb / 2.2046226) * 10000) / 10000;
  return Math.round(lb * 10000) / 10000;
}

function convertLength(val, fromUnit, toUnit){
  const inches = fromUnit==='cm' ? val / 2.54 : val;
  if(toUnit==='cm') return Math.round(inches * 2.54 * 10000) / 10000;
  return Math.round(inches * 10000) / 10000;
}

async function handleCatchSubmit(e, gid, game, myId){
  e.preventDefault();
  const error=(m)=>showBanner(m, true);
  if((game.status || 'active') !== 'active') return error('This game is not accepting new catches right now.');
  const sel = document.getElementById('speciesSelect').value;
  const otherName = document.getElementById('otherName').value;
  if(!sel) return error('Pick a species.');

  const weightStr = document.getElementById('weight').value.trim();
  const lengthStr = document.getElementById('length').value.trim();
  const weightInputUnit = document.getElementById('weightUnit')?.value || game.weight_unit;
  const lengthInputUnit = document.getElementById('lengthUnit')?.value || game.length_unit;
  const bait = document.getElementById('bait').value.trim();
  const locationVal = document.getElementById('location').value.trim();
  const catchTimeVal = (document.getElementById('catchTime')||{}).value || '';
  const file = document.getElementById('photo').files[0];

  if(game.weight_required && !weightStr) return error('Weight is required.');
  if(game.length_required && !lengthStr) return error('Length is required.');
  if(!file) return error('A photo is required.');

  const weightRaw = weightStr ? parseFloat(weightStr) : null;
  const lengthRaw = lengthStr ? parseFloat(lengthStr) : null;
  if(weightStr && !Number.isFinite(weightRaw)) return error('Weight must be a number.');
  if(lengthStr && !Number.isFinite(lengthRaw)) return error('Length must be a number.');

  const weight = weightRaw !== null ? convertWeight(weightRaw, weightInputUnit, game.weight_unit) : null;
  const length = lengthRaw !== null ? convertLength(lengthRaw, lengthInputUnit, game.length_unit) : null;

  let caught_at = new Date().toISOString();
  const time_manual = !!catchTimeVal;
  if(catchTimeVal){
    const t = new Date(catchTimeVal);
    if(isNaN(t.getTime())) return error('Invalid catch time.');
    if(t > new Date()) return error('Catch time cannot be in the future.');
    caught_at = t.toISOString();
  }

  const submitBtn = document.getElementById('catchSubmitBtn');
  submitBtn.disabled = true;

  const r = await resolveSpeciesId(gid, sel, otherName, myId);
  if(r.error){ submitBtn.disabled=false; return error(r.error); }

  const { data: created, error: insErr } = await sb.from('catches').insert({
    game_id: gid, user_id: myId, species_id: r.id,
    weight, length, bait: bait||null, location: locationVal||null, status:'approved',
    caught_at, time_manual
  }).select('id').single();
  if(insErr){ submitBtn.disabled=false; return error('Could not save catch: '+insErr.message); }

  const compressed = await compressImage(file);
  const path = `${gid}/${created.id}/${crypto.randomUUID()}.jpg`;
  const up = await sb.storage.from('catch-photos').upload(path, compressed, { contentType: 'image/jpeg' });
  if(up.error){
    await sb.from('catches').delete().eq('id', created.id);
    submitBtn.disabled=false;
    return error('Photo upload failed: '+up.error.message);
  }
  const photoRow = await sb.from('catch_photos').insert({ catch_id: created.id, url: path, uploaded_by: myId });
  if(photoRow.error){
    await sb.storage.from('catch-photos').remove([path]);
    await sb.from('catches').delete().eq('id', created.id);
    submitBtn.disabled=false;
    return error('Could not record photo: '+photoRow.error.message);
  }

  location.href = `player.html?id=${gid}&user=${myId}${r.pending?'&pending=1':''}`;
}

// ============================================================
// Catch detail modal (challenge / vote / defend)  — CP-23
// Replaces the old catch.html page. Opened wherever a catch is clickable;
// catch.html now redirects to game.html?...&catch=<id> which auto-opens this.
// ============================================================

// Optional refresh hook: a page sets this so the underlying feed/leaderboard
// re-renders after a mutating action (challenge/vote/resolve) when the modal closes.
let _catchModalRefresh = null;
let _catchModalDirty = false;

function ensureCatchModal(){
  let ov = document.getElementById('catchModal');
  if(ov) return ov;
  ov = document.createElement('div');
  ov.id = 'catchModal'; ov.className = 'modal-overlay';
  ov.innerHTML =
    `<div class="modal-card" role="dialog" aria-modal="true" aria-label="Catch detail">
       <button type="button" class="modal-close" aria-label="Close">✕</button>
       <div id="catchModalBody"></div>
     </div>`;
  document.body.appendChild(ov);
  ov.querySelector('.modal-close').addEventListener('click', closeCatchModal);
  ov.addEventListener('click', (e)=>{ if(e.target===ov) closeCatchModal(); });
  document.addEventListener('keydown', (e)=>{ if(e.key==='Escape' && ov.style.display==='flex') closeCatchModal(); });
  return ov;
}

function closeCatchModal(){
  const ov = document.getElementById('catchModal');
  if(ov) ov.style.display='none';
  document.body.classList.remove('modal-open');
  const u = new URL(location.href);
  if(u.searchParams.has('catch')){ u.searchParams.delete('catch'); history.replaceState(null,'',u); }
  if(_catchModalDirty){ _catchModalDirty=false; if(typeof _catchModalRefresh==='function') _catchModalRefresh(); }
}

// Open the catch modal. Self-sufficient (loads profile + game) so any call site
// only needs the game id + catch id.
async function openCatchModal(gid, catchId){
  const profile = await requireProfile(); if(!profile) return;
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  if(!(await isMember(gid, profile.id))){ showBanner('You are not a member of this game.', true); return; }
  const ov = ensureCatchModal();
  document.getElementById('catchModalBody').innerHTML = '<div class="muted">Loading…</div>';
  ov.style.display = 'flex';
  document.body.classList.add('modal-open');
  const u = new URL(location.href); u.searchParams.set('catch', catchId); history.replaceState(null,'',u);
  await renderCatchDetail(gid, game, catchId, profile.id);
}

async function renderCatchDetail(gid, game, catchId, myId){
  const host=document.getElementById('catchModalBody'); if(!host) return;
  host.innerHTML='<div class="muted">Loading\u2026</div>';

  const [{ data: c, error }, { data: allCatches }, { data: mem }] = await Promise.all([
    sb.from('catches').select('id, user_id, weight, length, bait, location, caught_at, time_manual, status, species(id, name, points, status), catch_photos(id, url)').eq('id', catchId).single(),
    sb.from('catches').select('id, user_id, weight, caught_at, time_manual, status, species(id, status, points, big_fish_threshold)').eq('game_id', gid),
    sb.from('game_members').select('user_id').eq('game_id', gid)
  ]);
  if(error || !c){ host.innerHTML='<div class="muted">Catch not found.</div>'; return; }
  const sp = c.species || {};
  const memberCount = (mem||[]).length;
  const isOwner = game.owner_id === myId;
  const isSubmitter = c.user_id === myId;

  const { data: chs } = await sb.from('challenges')
    .select('id, status, result, resolved_by, opened_by, opened_at')
    .eq('catch_id', catchId).order('opened_at', { ascending:false }).limit(1);
  const ch = (chs||[])[0] || null;

  const scores = computeGameScores(game, allCatches||[]);

  const photos = c.catch_photos || [];
  const urlMap = await signedUrls(photos.map(p=>p.url));
  const photosHtml = photos.map(p=>{
    const u=urlMap[p.url];
    return u?`<img src="${u}" alt="catch" style="width:100%;max-width:320px;border-radius:12px;margin:6px 0;">`:'';
  }).join('');

  const angler = (await fetchProfiles([c.user_id]))[c.user_id] || {};

  const parts=[];
  parts.push(c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA');
  if(c.length!=null) parts.push(`${c.length} ${game.length_unit}`);
  if(c.bait) parts.push(`on ${esc(c.bait)}`);
  if(c.location) parts.push(`at ${esc(c.location)}`);
  const meta=parts.join(' \u00b7 ');

  let challengeHtml='';
  if(!ch){
    if(c.status==='approved' && !isSubmitter){
      challengeHtml = `<button class="btn btn-danger" id="cdOpenChallenge">Challenge this catch</button>
        <p class="small">Opens a vote. Everyone votes keep or remove; a catch can be challenged only once.</p>`;
    } else {
      challengeHtml = '<p class="muted">No challenge on this catch.</p>';
    }
  } else if(ch.status==='open'){
    const { data: votes } = await sb.from('challenge_votes').select('user_id, vote').eq('challenge_id', ch.id);
    const vs = votes||[];
    const keep = vs.filter(v=>v.vote==='keep').length;
    const remove = vs.filter(v=>v.vote==='remove').length;
    const myVote = (vs.find(v=>v.user_id===myId)||{}).vote || null;
    challengeHtml = `
      <div class="section">
        <h2 style="margin-top:0;">Challenge open</h2>
        <p>Keep ${keep} \u00b7 Remove ${remove} \u00b7 ${vs.length} of ${memberCount} voted</p>
        <p class="small">Your vote: ${myVote?`<strong>${esc(myVote)}</strong>`:'not yet'}</p>
        <div class="row" style="gap:8px;">
          <button class="btn ${myVote==='keep'?'btn-success':''}" data-vote="keep">Keep</button>
          <button class="btn ${myVote==='remove'?'btn-danger':''}" data-vote="remove">Remove</button>
        </div>
        ${isOwner?`<div style="margin-top:12px;"><p class="small">Owner decision (breaks ties or closes early) &mdash; currently <strong>${keep} keep</strong> vs <strong>${remove} remove</strong>:</p>
          <div class="row" style="gap:8px;">
            <button class="btn btn-success" data-owner="keep">Decide: keep</button>
            <button class="btn btn-danger" data-owner="remove">Decide: remove</button>
          </div></div>`:''}
        ${isSubmitter?`<div style="margin-top:12px;">
          <label for="defendPhoto">Add a photo to defend this catch</label>
          <input id="defendPhoto" type="file" accept="image/*"/>
          <button class="btn" id="cdDefendBtn" style="margin-top:8px;">Add photo</button>
        </div>`:''}
      </div>`;
  } else {
    const kept = ch.result==='keep';
    challengeHtml = `<div class="section">
      <h2 style="margin-top:0;">Challenge resolved</h2>
      <p>${kept?'Kept':'Removed'} ${ch.resolved_by==='owner'?'(owner decision)':'(by vote)'}.</p>
    </div>`;
  }

  host.innerHTML=`
    <div><strong style="font-size:1.2rem;">${esc(sp.name||'?')}</strong> ${catchLabel(c, sp, scores.breakdown[c.id])}</div>
    <div class="muted small" style="margin:4px 0;">by @${esc(angler.username||'?')}${meta?' \u00b7 '+meta:''} \u00b7 ${formatTime(c.caught_at)}</div>
    ${photosHtml}
    <div style="margin-top:12px;">${challengeHtml}</div>`;

  const openBtn=document.getElementById('cdOpenChallenge');
  if(openBtn) openBtn.addEventListener('click', ()=> openChallengeAndGo(gid, catchId));

  host.querySelectorAll('button[data-vote]').forEach(b=> b.addEventListener('click', async ()=>{
    const { error } = await sb.rpc('cast_challenge_vote', { p_challenge: ch.id, p_vote: b.getAttribute('data-vote') });
    if(error) return showBanner(error.message||'Could not vote.', true);
    _catchModalDirty = true;
    await renderCatchDetail(gid, game, catchId, myId);
  }));
  host.querySelectorAll('button[data-owner]').forEach(b=> b.addEventListener('click', async ()=>{
    const { error } = await sb.rpc('owner_close_challenge', { p_challenge: ch.id, p_result: b.getAttribute('data-owner') });
    if(error) return showBanner(error.message||'Could not close.', true);
    _catchModalDirty = true;
    await renderCatchDetail(gid, game, catchId, myId);
  }));
  const defendBtn=document.getElementById('cdDefendBtn');
  if(defendBtn) defendBtn.addEventListener('click', async ()=>{
    const file=document.getElementById('defendPhoto').files[0];
    if(!file) return showBanner('Choose a photo first.', true);
    defendBtn.disabled=true;
    const compressedDefend = await compressImage(file);
    const path=`${gid}/${catchId}/${crypto.randomUUID()}.jpg`;
    const up=await sb.storage.from('catch-photos').upload(path, compressedDefend, { contentType:'image/jpeg' });
    if(up.error){ defendBtn.disabled=false; return showBanner('Upload failed: '+up.error.message, true); }
    const row=await sb.from('catch_photos').insert({ catch_id:catchId, url:path, uploaded_by:myId });
    if(row.error){ await sb.storage.from('catch-photos').remove([path]); defendBtn.disabled=false; return showBanner('Could not save photo: '+row.error.message, true); }
    showBanner('Photo added.');
    await renderCatchDetail(gid, game, catchId, myId);
  });
}

// ============================================================
// Edit & delete own catch
// ============================================================
async function initCatchEdit(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'ceName', userId:'ceUser', avatarId:'ceAvatar' });

  const qs = new URLSearchParams(location.search);
  const gid = qs.get('id'); const catchId = qs.get('catch');
  if(!gid || !catchId){ location.href='home.html'; return; }

  const [game, { data: c, error }] = await Promise.all([
    loadGame(gid),
    sb.from('catches')
      .select('id, user_id, weight, length, bait, location, caught_at, time_manual, species_id, species(id, name, status), catch_photos(id, url)')
      .eq('id', catchId).single()
  ]);
  if(!game){ showBanner('Game not found.', true); return; }
  if(error || !c){ showBanner('Catch not found.', true); return; }
  if(c.user_id !== profile.id){ showBanner('You can only edit your own catches.', true); return; }

  document.getElementById('ceBack').href = `player.html?id=${gid}&user=${profile.id}`;
  document.getElementById('ceTitle').textContent = 'Edit catch — ' + game.name;

  const wLabel = document.getElementById('weightLabel');
  const lLabel = document.getElementById('lengthLabel');
  if(wLabel) wLabel.textContent = `Weight${game.weight_required?' *':''}`;
  if(lLabel) lLabel.textContent = `Length${game.length_required?' *':''}`;
  const wUnitSel = document.getElementById('weightUnit');
  const lUnitSel = document.getElementById('lengthUnit');
  if(wUnitSel) wUnitSel.value = game.weight_unit;
  if(lUnitSel) lUnitSel.value = game.length_unit;

  // Show existing photos
  const existingPhotos = document.getElementById('existingPhotos');
  if(existingPhotos && c.catch_photos?.length){
    const urlMap = await signedUrls(c.catch_photos.map(p=>p.url));
    const label = document.createElement('label');
    label.textContent = 'Existing photos'; label.style.fontWeight='600';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; margin-top:6px; margin-bottom:4px;';
    c.catch_photos.forEach(p=>{
      const url = urlMap[p.url]; if(!url) return;
      const img = document.createElement('img');
      img.src=url; img.style.cssText='width:80px;height:80px;object-fit:cover;border-radius:10px;border:1px solid var(--line);';
      wrap.appendChild(img);
    });
    existingPhotos.appendChild(label);
    existingPhotos.appendChild(wrap);
  }

  // Species select: active species + current species even if non-active
  const { data: species } = await sb.from('species')
    .select('id, name, status').eq('game_id', gid).in('status',['active','pending']).order('name');
  let allSpecies = species || [];
  if(c.species && !allSpecies.find(s=>s.id===c.species.id)) allSpecies = [...allSpecies, c.species];
  const sel = document.getElementById('speciesSelect');
  sel.innerHTML = allSpecies.map(s=>
    `<option value="${s.id}"${s.id===c.species_id?' selected':''}>${esc(s.name)}${s.status!=='active'?' ('+s.status+')':''}</option>`
  ).join('') + '<option value="__other__">Other (type a new one)…</option>';
  const otherWrap = document.getElementById('otherWrap');
  sel.addEventListener('change', ()=>{ otherWrap.style.display = sel.value==='__other__' ? '' : 'none'; });

  // Pre-fill fields
  if(c.weight != null) document.getElementById('weight').value = c.weight;
  if(c.length != null) document.getElementById('length').value = c.length;
  if(c.bait)     document.getElementById('bait').value = c.bait;
  if(c.location) document.getElementById('location').value = c.location;

  // Pre-fill catch time (UTC → local)
  const catchTimeInput = document.getElementById('catchTime');
  const timeWarning    = document.getElementById('timeWarning');
  if(catchTimeInput && c.caught_at){
    const d = new Date(c.caught_at);
    catchTimeInput.value = new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,16);
    catchTimeInput.dataset.original = catchTimeInput.value;
  }
  if(catchTimeInput && timeWarning){
    timeWarning.style.display = c.time_manual ? '' : 'none';
    catchTimeInput.addEventListener('change', ()=>{ timeWarning.style.display = catchTimeInput.value ? '' : 'none'; });
  }

  previewAvatar('photo', 'photoPreview');
  const preview = document.getElementById('photoPreview');
  document.getElementById('photo').addEventListener('change', ()=>{ if(preview) preview.style.display=''; });

  document.getElementById('editForm').addEventListener('submit', (e)=>handleCatchEdit(e, gid, game, catchId, profile.id, c));
  document.getElementById('deleteBtn').addEventListener('click', ()=>handleCatchDelete(gid, catchId, c.catch_photos||[], profile.id));
}

async function handleCatchEdit(e, gid, game, catchId, myId, original){
  e.preventDefault();
  const error = (m)=>showBanner(m, true);

  const sel = document.getElementById('speciesSelect').value;
  const otherName = document.getElementById('otherName').value;
  const weightStr = document.getElementById('weight').value.trim();
  const lengthStr = document.getElementById('length').value.trim();
  const weightInputUnit = document.getElementById('weightUnit')?.value || game.weight_unit;
  const lengthInputUnit = document.getElementById('lengthUnit')?.value || game.length_unit;
  const bait        = document.getElementById('bait').value.trim();
  const locationVal = document.getElementById('location').value.trim();
  const catchTimeInput = document.getElementById('catchTime');
  const catchTimeVal   = catchTimeInput?.value || '';
  const file = document.getElementById('photo').files[0];

  if(game.weight_required && !weightStr) return error('Weight is required.');
  if(game.length_required && !lengthStr) return error('Length is required.');

  const weightRaw = weightStr ? parseFloat(weightStr) : null;
  const lengthRaw = lengthStr ? parseFloat(lengthStr) : null;
  if(weightStr && !Number.isFinite(weightRaw)) return error('Weight must be a number.');
  if(lengthStr && !Number.isFinite(lengthRaw)) return error('Length must be a number.');

  const weight = weightRaw !== null ? convertWeight(weightRaw, weightInputUnit, game.weight_unit) : null;
  const length = lengthRaw !== null ? convertLength(lengthRaw, lengthInputUnit, game.length_unit) : null;

  // Determine caught_at + time_manual
  let caught_at   = original.caught_at;
  let time_manual = original.time_manual;
  if(catchTimeVal){
    const t = new Date(catchTimeVal);
    if(isNaN(t.getTime())) return error('Invalid catch time.');
    if(t > new Date()) return error('Catch time cannot be in the future.');
    // Only mark manual if the user actually changed the value
    if(catchTimeVal !== catchTimeInput.dataset.original){
      caught_at   = t.toISOString();
      time_manual = true;
    }
  }

  const saveBtn = document.getElementById('saveBtn');
  saveBtn.disabled = true;

  // Resolve species (supports "other")
  const r = await resolveSpeciesId(gid, sel, otherName, myId);
  if(r.error){ saveBtn.disabled=false; return error(r.error); }

  // Upload new photo if provided
  if(file){
    const compressed = await compressImage(file);
    const path = `${gid}/${catchId}/${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from('catch-photos').upload(path, compressed, { contentType:'image/jpeg' });
    if(up.error){ saveBtn.disabled=false; return error('Photo upload failed: '+up.error.message); }
    const photoRow = await sb.from('catch_photos').insert({ catch_id:catchId, url:path, uploaded_by:myId });
    if(photoRow.error){
      await sb.storage.from('catch-photos').remove([path]);
      saveBtn.disabled=false; return error('Could not save photo: '+photoRow.error.message);
    }
  }

  const { error: upErr } = await sb.from('catches').update({
    species_id: r.id, weight, length,
    bait: bait||null, location: locationVal||null,
    caught_at, time_manual
  }).eq('id', catchId).eq('user_id', myId);

  if(upErr){ saveBtn.disabled=false; return error('Could not save: '+upErr.message); }
  location.href = `player.html?id=${gid}&user=${myId}`;
}

async function handleCatchDelete(gid, catchId, catchPhotos, myId){
  if(!confirm('Delete this catch? This cannot be undone.')) return;

  const paths = (catchPhotos||[]).map(p=>p.url).filter(Boolean);
  if(paths.length) await sb.storage.from('catch-photos').remove(paths);
  await sb.from('catch_photos').delete().eq('catch_id', catchId);

  const { error } = await sb.from('catches').delete().eq('id', catchId).eq('user_id', myId);
  if(error){ return showBanner('Could not delete: '+error.message, true); }
  location.href = `player.html?id=${gid}&user=${myId}`;
}

// ============================================================
// Trips (CP-16.2 / 16.3) — active session, quick-add, finalize.
// Quick-added catches are drafts in trip_entries (caught_at stamped live).
// "End trip" validates each against the game's required fields and inserts
// real catches (carrying caught_at + trip_id); 0 entries = a skunked trip.
// ============================================================
let _tripSpecies = [];

async function getActiveTrip(gid, userId){
  const { data } = await sb.from('trips').select('*')
    .eq('game_id', gid).eq('user_id', userId).eq('status', 'active').maybeSingle();
  return data || null;
}

async function initTrip(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'trName', userId:'trUser', avatarId:'trAvatar' });

  const gid = gameIdFromUrl();
  if(!gid){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  const role = await getMemberRole(gid, profile.id);
  if(!role){ showBanner('You are not a member of this game.', true); return; }
  if(role === 'viewer'){ location.href = `game.html?id=${gid}`; return; }

  document.getElementById('trBack').href = `game.html?id=${gid}`;
  document.getElementById('trTitle').textContent = 'Trip — ' + game.name;

  const { data: species } = await sb.from('species')
    .select('id, name').eq('game_id', gid).eq('status','active').order('name');
  _tripSpecies = species || [];

  renderTripScreen(gid, game, profile.id, await getActiveTrip(gid, profile.id));
}

function renderTripScreen(gid, game, myId, trip){
  const startEl  = document.getElementById('trStart');
  const activeEl = document.getElementById('trActive');
  const isActive = (game.status || 'active') === 'active';

  if(!trip){
    startEl.style.display = ''; activeEl.style.display = 'none';
    const btn = document.getElementById('trStartBtn');
    btn.onclick = async ()=>{
      if(!isActive) return showBanner('This game is not accepting catches right now.', true);
      btn.disabled = true;
      const name = document.getElementById('trTripName').value.trim() || null;
      const loc = document.getElementById('trLocation').value.trim() || null;
      const notes = document.getElementById('trNotes').value.trim() || null;
      const { data, error } = await sb.from('trips')
        .insert({ game_id: gid, user_id: myId, name, location: loc, notes }).select('*').single();
      btn.disabled = false;
      if(error) return showBanner('Could not start trip: '+error.message, true);
      renderTripScreen(gid, game, myId, data);
    };
    return;
  }

  startEl.style.display = 'none'; activeEl.style.display = '';
  document.getElementById('trMeta').innerHTML =
    `<strong style="color:var(--text);font-size:1rem;">${esc(trip.name || 'Unnamed trip')}</strong>
     <button class="btn btn-ghost" id="trRename" style="padding:2px 8px;font-size:.78rem;">Rename</button>
     <br>Started ${formatTime(trip.started_at)}${trip.location ? ' · '+esc(trip.location) : ''}`;
  document.getElementById('trRename').onclick = async ()=>{
    const nn = window.prompt('Trip name:', trip.name || '');
    if(nn === null) return;
    const val = nn.trim() || null;
    const { error } = await sb.from('trips').update({ name: val }).eq('id', trip.id);
    if(error) return showBanner('Could not rename: '+error.message, true);
    trip.name = val;
    renderTripScreen(gid, game, myId, trip);
  };

  document.getElementById('trQuickAdd').onclick = async ()=>{
    const { error } = await sb.from('trip_entries').insert({ trip_id: trip.id });
    if(error) return showBanner('Could not add: '+error.message, true);
    renderTripEntries(gid, game, myId, trip);
  };
  document.getElementById('trEndBtn').onclick     = ()=> endTrip(gid, game, myId, trip);
  document.getElementById('trDiscardBtn').onclick = ()=> discardTrip(gid, myId, trip);

  renderTripEntries(gid, game, myId, trip);
}

// Which game-required fields is this entry still missing? null = ready to submit.
function entryMissing(e, game){
  const miss = [];
  if(!e.species_id) miss.push('species');
  if(game.weight_required && e.weight == null) miss.push('weight');
  if(game.length_required && e.length == null) miss.push('length');
  if(!e.photo_url) miss.push('photo');
  return miss.length ? miss.join(', ') : null;
}

async function renderTripEntries(gid, game, myId, trip){
  const host = document.getElementById('trEntries'); if(!host) return;
  const { data: entries } = await sb.from('trip_entries')
    .select('id, caught_at, species_id, weight, length, bait, location, photo_url, species(name)')
    .eq('trip_id', trip.id).order('caught_at');
  const es = entries || [];
  document.getElementById('trCount').textContent = es.length;

  const urlMap = await signedUrls(es.map(e=>e.photo_url));
  host.innerHTML = es.length ? '' : '<div class="muted">No catches yet — tap “Quick add a catch” each time you land one.</div>';
  const frag = document.createDocumentFragment();
  let incomplete = 0;
  es.forEach(e=>{
    const miss = entryMissing(e, game);
    if(miss) incomplete++;
    const url = e.photo_url ? urlMap[e.photo_url] : null;
    const bits = [];
    if(e.weight != null) bits.push(`${e.weight} ${game.weight_unit}`);
    if(e.length != null) bits.push(`${e.length} ${game.length_unit}`);
    const row = document.createElement('div');
    row.className = 'ex-row' + (miss ? ' ex-row--challenged' : '');
    row.innerHTML = `
      <div class="ex-left">
        ${url ? `<img class="ex-avatar" style="width:56px;height:56px;" src="${url}" alt=""/>`
              : '<div class="ex-avatar" style="width:56px;height:56px;display:flex;align-items:center;justify-content:center;font-size:1.3rem;">📷</div>'}
        <div>
          <div><strong>${esc(e.species?.name || 'Needs details')}</strong>${bits.length?` <span class="muted small">${bits.join(' · ')}</span>`:''}</div>
          <div class="muted small">${formatTime(e.caught_at)}</div>
          ${miss ? `<div class="small" style="color:var(--warn);">needs: ${esc(miss)}</div>`
                 : '<div class="small" style="color:var(--accent-2);">ready</div>'}
        </div>
      </div>
      <div class="row" style="gap:6px;">
        <button class="btn btn-ghost" data-edit="${e.id}">Edit</button>
        <button class="btn btn-danger" data-del="${e.id}">✕</button>
      </div>`;
    frag.appendChild(row);
  });
  host.appendChild(frag);

  const hint = document.getElementById('trEndHint');
  if(es.length === 0){ hint.textContent = 'Ending now records a skunked trip (no catches).'; hint.style.color = 'var(--muted)'; }
  else if(incomplete){ hint.textContent = `${incomplete} catch${incomplete>1?'es':''} still need required details before you can submit.`; hint.style.color = 'var(--warn)'; }
  else { hint.textContent = 'All catches ready to submit.'; hint.style.color = 'var(--accent-2)'; }

  host.onclick = (ev)=>{
    const editBtn = ev.target.closest('button[data-edit]');
    if(editBtn){ const e = es.find(x=>x.id===editBtn.dataset.edit); if(e) openEntryEdit(gid, game, myId, trip, e); return; }
    const delBtn = ev.target.closest('button[data-del]');
    if(delBtn){ deleteEntry(gid, game, myId, trip, es.find(x=>x.id===delBtn.dataset.del)); }
  };
}

async function deleteEntry(gid, game, myId, trip, e){
  if(!e || !confirm('Remove this catch from the trip?')) return;
  if(e.photo_url) await sb.storage.from('catch-photos').remove([e.photo_url]);
  const { error } = await sb.from('trip_entries').delete().eq('id', e.id);
  if(error) return showBanner('Could not remove: '+error.message, true);
  renderTripEntries(gid, game, myId, trip);
}

function ensureEntryModal(){
  let ov = document.getElementById('entryModal');
  if(ov) return ov;
  ov = document.createElement('div');
  ov.id = 'entryModal'; ov.className = 'modal-overlay';
  ov.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-label="Edit catch">
      <button type="button" class="modal-close" aria-label="Close">✕</button>
      <div id="entryModalBody"></div>
    </div>`;
  document.body.appendChild(ov);
  const close = ()=>{ ov.style.display='none'; document.body.classList.remove('modal-open'); };
  ov.querySelector('.modal-close').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape' && ov.style.display==='flex') close(); });
  return ov;
}

function openEntryEdit(gid, game, myId, trip, entry){
  const ov = ensureEntryModal();
  const speciesOpts = '<option value="">Select a species…</option>'
    + _tripSpecies.map(s=>`<option value="${s.id}"${s.id===entry.species_id?' selected':''}>${esc(s.name)}</option>`).join('')
    + '<option value="__other__">Other (type a new one)…</option>';
  document.getElementById('entryModalBody').innerHTML = `
    <h2 style="margin-top:0;">Catch details</h2>
    <div class="muted small" style="margin-bottom:10px;">${formatTime(entry.caught_at)}</div>
    <div id="entryBanner" class="banner" style="display:none;"></div>
    <div><label>Photo${entry.photo_url?'':' *'}</label>
      <input id="enPhoto" type="file" accept="image/*"/>
      <img id="enPreview" style="width:120px;height:120px;object-fit:cover;border-radius:12px;border:1px solid var(--line);margin-top:8px;display:none;"/></div>
    <div style="margin-top:10px;"><label>Species</label><select id="enSpecies">${speciesOpts}</select></div>
    <div id="enOtherWrap" style="display:none;margin-top:8px;"><label>New species name</label><input id="enOther" type="text" placeholder="e.g. Bluegill"/></div>
    <div style="margin-top:10px;"><label>Weight${game.weight_required?' *':''}</label>
      <div class="row" style="gap:8px;"><input id="enWeight" type="number" step="0.01" style="flex:1;" value="${entry.weight ?? ''}"/>
        <select id="enWUnit" style="width:auto;"><option value="lb">lb</option><option value="kg">kg</option><option value="oz">oz</option></select></div></div>
    <div style="margin-top:10px;"><label>Length${game.length_required?' *':''}</label>
      <div class="row" style="gap:8px;"><input id="enLength" type="number" step="0.01" style="flex:1;" value="${entry.length ?? ''}"/>
        <select id="enLUnit" style="width:auto;"><option value="in">in</option><option value="cm">cm</option></select></div></div>
    <div style="margin-top:10px;"><label>Bait / lure (optional)</label><input id="enBait" type="text" value="${entry.bait?esc(entry.bait):''}"/></div>
    <div style="margin-top:10px;"><label>Location (optional)</label><input id="enLoc" type="text" value="${entry.location?esc(entry.location):''}"/></div>
    <button id="enSave" class="btn btn-block" style="margin-top:14px;">Save</button>`;
  ov.style.display = 'flex'; document.body.classList.add('modal-open');

  const prev = document.getElementById('enPreview');
  if(entry.photo_url) signedUrl(entry.photo_url).then(u=>{ if(u){ prev.src=u; prev.style.display='block'; } });
  document.getElementById('enWUnit').value = game.weight_unit;
  document.getElementById('enLUnit').value = game.length_unit;
  const sel = document.getElementById('enSpecies');
  const otherWrap = document.getElementById('enOtherWrap');
  sel.addEventListener('change', ()=>{ otherWrap.style.display = sel.value==='__other__' ? '' : 'none'; });
  const fileInput = document.getElementById('enPhoto');
  fileInput.addEventListener('change', ()=>{ const f=fileInput.files[0]; if(f) fileToDataURL(f).then(u=>{ prev.src=u; prev.style.display='block'; }); });
  document.getElementById('enSave').onclick = ()=> saveEntry(gid, game, myId, trip, entry, ov);
}

async function saveEntry(gid, game, myId, trip, entry, ov){
  const err = (m)=>{ const b=document.getElementById('entryBanner'); if(b){ b.textContent=m; b.className='banner err'; b.style.display=''; } };
  const btn = document.getElementById('enSave'); btn.disabled = true;
  const done = ()=>{ btn.disabled = false; };

  const selVal = document.getElementById('enSpecies').value;
  const otherName = document.getElementById('enOther').value;
  const wStr = document.getElementById('enWeight').value.trim();
  const lStr = document.getElementById('enLength').value.trim();
  const file = document.getElementById('enPhoto').files[0];

  const weightRaw = wStr ? parseFloat(wStr) : null;
  const lengthRaw = lStr ? parseFloat(lStr) : null;
  if(wStr && !Number.isFinite(weightRaw)){ done(); return err('Weight must be a number.'); }
  if(lStr && !Number.isFinite(lengthRaw)){ done(); return err('Length must be a number.'); }

  const update = {
    weight: weightRaw !== null ? convertWeight(weightRaw, document.getElementById('enWUnit').value, game.weight_unit) : null,
    length: lengthRaw !== null ? convertLength(lengthRaw, document.getElementById('enLUnit').value, game.length_unit) : null,
    bait: document.getElementById('enBait').value.trim() || null,
    location: document.getElementById('enLoc').value.trim() || null
  };

  if(selVal){
    const r = await resolveSpeciesId(gid, selVal, otherName, myId);
    if(r.error){ done(); return err(r.error); }
    update.species_id = r.id;
  }

  if(file){
    const compressed = await compressImage(file);
    const path = `${gid}/trip-${trip.id}/${entry.id}-${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from('catch-photos').upload(path, compressed, { contentType:'image/jpeg' });
    if(up.error){ done(); return err('Photo upload failed: '+up.error.message); }
    if(entry.photo_url) await sb.storage.from('catch-photos').remove([entry.photo_url]);
    update.photo_url = path;
  }

  const { error } = await sb.from('trip_entries').update(update).eq('id', entry.id);
  if(error){ done(); return err('Could not save: '+error.message); }
  ov.style.display='none'; document.body.classList.remove('modal-open');
  renderTripEntries(gid, game, myId, trip);
}

async function endTrip(gid, game, myId, trip){
  const { data: entries } = await sb.from('trip_entries')
    .select('id, caught_at, species_id, weight, length, bait, location, photo_url').eq('trip_id', trip.id).order('caught_at');
  const es = entries || [];
  const incomplete = es.filter(e=> entryMissing(e, game));
  if(incomplete.length) return showBanner(`${incomplete.length} catch(es) still need required details — edit them before submitting.`, true);
  if(es.length === 0 && !confirm('End this trip with no catches? It will be recorded as a skunked trip.')) return;

  const endBtn = document.getElementById('trEndBtn'); endBtn.disabled = true;
  for(const e of es){
    const { data: created, error } = await sb.from('catches').insert({
      game_id: gid, user_id: myId, species_id: e.species_id,
      weight: e.weight, length: e.length, bait: e.bait, location: e.location,
      status: 'approved', caught_at: e.caught_at, time_manual: false, trip_id: trip.id
    }).select('id').single();
    if(error){ endBtn.disabled=false; return showBanner('Could not submit a catch: '+error.message, true); }
    if(e.photo_url) await sb.from('catch_photos').insert({ catch_id: created.id, url: e.photo_url, uploaded_by: myId });
  }
  await sb.from('trip_entries').delete().eq('trip_id', trip.id);
  await sb.from('trips').update({ status:'ended', ended_at: new Date().toISOString() }).eq('id', trip.id);
  location.href = `player.html?id=${gid}&user=${myId}`;
}

async function discardTrip(gid, myId, trip){
  if(!confirm('Discard this trip and everything logged in it? This cannot be undone.')) return;
  const { data: entries } = await sb.from('trip_entries').select('photo_url').eq('trip_id', trip.id);
  const paths = (entries||[]).map(e=>e.photo_url).filter(Boolean);
  if(paths.length) await sb.storage.from('catch-photos').remove(paths);
  await sb.from('trip_entries').delete().eq('trip_id', trip.id);
  await sb.from('trips').delete().eq('id', trip.id);
  location.href = `game.html?id=${gid}`;
}

// CP-16.4: read-only detail for one trip — summary + its catches.
async function initTripView(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'tvName', userId:'tvUser', avatarId:'tvAvatar' });

  const qs = new URLSearchParams(location.search);
  const gid = qs.get('id'); const tripId = qs.get('trip');
  if(!gid || !tripId){ location.href='home.html'; return; }
  const game = await loadGame(gid);
  if(!game){ showBanner('Game not found.', true); return; }
  if(!(await isMember(gid, profile.id))){ showBanner('You are not a member of this game.', true); return; }

  const { data: trip } = await sb.from('trips').select('*').eq('id', tripId).maybeSingle();
  if(!trip || trip.game_id !== gid){ showBanner('Trip not found.', true); return; }
  document.getElementById('tvBack').href = `player.html?id=${gid}&user=${trip.user_id}`;
  document.getElementById('tvTitle').textContent = trip.name || 'Unnamed trip';

  const { data: catches } = await sb.from('catches')
    .select('id, weight, length, caught_at, status, species(name), catch_photos(url)')
    .eq('trip_id', tripId).order('caught_at');
  const cs = catches || [];

  const dur = (trip.started_at && trip.ended_at)
    ? formatDuration((new Date(trip.ended_at) - new Date(trip.started_at)) / 60000) : '—';
  const meta = [formatTime(trip.started_at)];
  if(trip.ended_at) meta.push(`ended ${formatTime(trip.ended_at)}`);
  meta.push(`${dur} fished`, `${cs.length} catch${cs.length===1?'':'es'}`);
  if(trip.location) meta.push(esc(trip.location));
  document.getElementById('tvMeta').innerHTML =
    `<div class="muted small">${meta.join(' · ')}</div>` +
    (trip.notes ? `<p style="margin:8px 0 0;">${esc(trip.notes)}</p>` : '');

  const host = document.getElementById('tvCatches');
  if(!cs.length){ host.innerHTML = '<div class="muted">Skunked — no catches this trip.</div>'; return; }
  const urlMap = await signedUrls(cs.map(c=>c.catch_photos?.[0]?.url));
  host.innerHTML = cs.map(c=>{
    const path = c.catch_photos?.[0]?.url;
    const url = path ? urlMap[path] : null;
    const bits = [];
    if(c.weight != null) bits.push(`${c.weight} ${game.weight_unit}`);
    if(c.length != null) bits.push(`${c.length} ${game.length_unit}`);
    return `<a class="ex-row" style="cursor:pointer; text-decoration:none; color:inherit;" href="game.html?id=${gid}&catch=${c.id}">
      <div class="ex-left">
        ${url ? `<img class="ex-avatar" style="width:56px;height:56px;" src="${url}" alt=""/>` : ''}
        <div>
          <div><strong>${esc(c.species?.name || '?')}</strong>${bits.length?` <span class="muted small">${bits.join(' · ')}</span>`:''}</div>
          <div class="muted small">${formatTime(c.caught_at)}</div>
        </div>
      </div></a>`;
  }).join('');
}

window.GamePages = {
  initGameView,
  initGameSettings,
  initCatchSubmit,
  initPlayer,
  initPlayerSettings,
  initCatchEdit,
  initTrip,
  initTripView
};

// ============================================================
// auth.js  --  Supabase-backed auth + lobby
// Ticket 1b: signup, login, home (your games), profile edit,
// create game, join games. In-game features come in later tickets.
//
// Everything here is async: each call hits the Supabase API over the
// network. `sb` is the client created in supabase.js.
// ============================================================

// ---- PWA bootstrap: manifest wiring + service worker (runs on every page) ----
(function initPWA(){
  const head = document.head;
  const add = (sel, make) => { if(!document.querySelector(sel)) head.appendChild(make()); };

  add('link[rel="manifest"]',        () => Object.assign(document.createElement('link'), { rel:'manifest', href:'manifest.json' }));
  add('link[rel="apple-touch-icon"]',() => Object.assign(document.createElement('link'), { rel:'apple-touch-icon', href:'apple-touch-icon.png' }));
  add('meta[name="apple-mobile-web-app-capable"]',          () => Object.assign(document.createElement('meta'), { name:'apple-mobile-web-app-capable', content:'yes' }));
  add('meta[name="apple-mobile-web-app-status-bar-style"]', () => Object.assign(document.createElement('meta'), { name:'apple-mobile-web-app-status-bar-style', content:'black-translucent' }));
  add('meta[name="theme-color"]',    () => Object.assign(document.createElement('meta'), { name:'theme-color', content:'#0b1020' }));

  if('serviceWorker' in navigator){
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(()=>{}));
  }
})();

// Blur number inputs on scroll so the wheel can't silently change their value.
document.addEventListener('wheel', e=>{ if(e.target.type==='number') e.target.blur(); }, {passive:true});

// ------------ small utils ------------
function txt(id){ const el=document.getElementById(id); return el ? el.value.trim() : ''; }
function rawPw(id){ const el=document.getElementById(id); return el ? el.value : ''; }
function intVal(id, def){ const el=document.getElementById(id); if(!el) return def; const n=parseInt(el.value,10); return Number.isFinite(n)?n:def; }
function floatVal(id, def){ const el=document.getElementById(id); if(!el) return def; const n=parseFloat(el.value); return Number.isFinite(n)?n:def; }

// HTML-escape any user-supplied string before putting it in innerHTML.
function esc(s){
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function formatTime(ts){ return new Date(ts).toLocaleString(); }

function fileToDataURL(file){
  return new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(file); });
}

// Resize + re-encode a photo file to JPEG at max maxPx on the longest side.
// Falls back to the original file if canvas is unavailable or encoding fails.
function compressImage(file, maxPx=1200, quality=0.82){
  return new Promise(resolve=>{
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = ()=>{
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if(width > maxPx || height > maxPx){
        if(width >= height){ height = Math.round(height * maxPx / width); width = maxPx; }
        else { width = Math.round(width * maxPx / height); height = maxPx; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => resolve(blob || file), 'image/jpeg', quality);
    };
    img.onerror = ()=>{ URL.revokeObjectURL(objectUrl); resolve(file); };
    img.src = objectUrl;
  });
}

// Upload a user's avatar to the public 'avatars' bucket (object name = user id,
// overwritten on change) and return a cache-busted public URL. Requires an
// authenticated session.
async function uploadAvatar(userId, file){
  const up = await sb.storage.from('avatars').upload(userId, file, {
    upsert: true, contentType: file.type || 'image/jpeg'
  });
  if(up.error) throw new Error(up.error.message);
  const { data } = sb.storage.from('avatars').getPublicUrl(userId);
  return `${data.publicUrl}?t=${Date.now()}`;
}

// ------------ banners ------------
function ensureBanner(){
  let el=document.getElementById('banner');
  if(!el){
    el=document.createElement('div'); el.id='banner'; el.className='banner';
    const host=document.querySelector('.card'); if(host) host.prepend(el);
  }
  return el;
}
function showBanner(message, isError=false){
  const el=ensureBanner(); el.textContent=message;
  el.classList.toggle('err', !!isError); el.style.display='block';
}

function previewAvatar(inputId, imgId){
  const input=document.getElementById(inputId); const img=document.getElementById(imgId);
  if(!input || !img) return;
  input.addEventListener('change', async ()=>{
    const f=input.files[0]; if(!f){ img.src=''; return; }
    try{ img.src=await fileToDataURL(f); }catch{}
  });
}

// ------------ auth / profile helpers ------------
async function currentUser(){
  const { data:{ user } } = await sb.auth.getUser();
  return user || null;
}
async function requireAuth(){
  const user = await currentUser();
  if(!user){ location.href='login.html'; return null; }
  return user;
}
async function loadProfile(userId){
  const { data, error } = await sb.from('profiles').select('*').eq('id', userId).single();
  if(error) return null;
  return data; // { id, username, display_name, avatar_url, created_at }
}
// requireAuth + ensure a profile row exists. Authenticated-but-no-profile
// (an abandoned signup) is sent back to signup to finish creating it.
async function requireProfile(){
  const user = await requireAuth(); if(!user) return null;
  const profile = await loadProfile(user.id);
  if(!profile){ location.href='signup.html'; return null; }
  return profile;
}
async function logout(){ await sb.auth.signOut(); location.href='login.html'; }

// Fetch { id: username } for a set of profile ids (for owner labels etc.)
async function fetchUsernames(ids){
  const map={};
  const unique=[...new Set((ids||[]).filter(Boolean))];
  if(unique.length===0) return map;
  const { data } = await sb.from('profiles').select('id, username').in('id', unique);
  (data||[]).forEach(p=>{ map[p.id]=p.username; });
  return map;
}

// fill the standard topbar (avatar / name / @username) given element ids,
// and wrap the topbar-left block in a profile link if it isn't already.
function fillTopbar(profile, { nameId, userId, avatarId }, fallbackName){
  const nm=document.getElementById(nameId); if(nm) nm.textContent = profile.display_name || fallbackName || profile.username;
  const uu=document.getElementById(userId); if(uu) uu.textContent = '@'+profile.username;
  const av=document.getElementById(avatarId); if(av && profile.avatar_url) av.src = profile.avatar_url;
  if(nm){
    const left = nm.closest('.topbar-left');
    if(left && !left.querySelector('.topbar-profile-link')){
      const a = document.createElement('a');
      a.href = 'profile.html'; a.className = 'topbar-profile-link';
      while(left.firstChild) a.appendChild(left.firstChild);
      left.appendChild(a);
    }
  }
}

// ============================================================
// Signup
// ============================================================
async function handleSignupSubmit(e){
  e.preventDefault();
  const name=txt('name'), username=txt('username'), email=txt('email');
  const pw=rawPw('password'), pw2=rawPw('password2');
  const file=document.getElementById('avatar').files[0];
  const error=(m)=>showBanner(m, true);

  if(!name || !username || !email || !pw || !pw2) return error('Please fill out all fields.');
  if(pw!==pw2) return error("Passwords don't match.");

  // If a previous attempt already created the auth account (e.g. the username
  // clashed and they're retrying), reuse that session instead of signing up again.
  let user = await currentUser();
  if(!user){
    const { data, error: signUpErr } = await sb.auth.signUp({ email, password: pw });
    if(signUpErr) return error(signUpErr.message);
    user = data.user;
  }
  if(!user) return error('Sign up failed. Please try again.');

  // Create the profile. Username uniqueness is enforced by a DB index;
  // a duplicate comes back as Postgres error 23505.
  const { error: profErr } = await sb.from('profiles').insert({
    id: user.id, username, display_name: name, avatar_url: null
  });
  if(profErr){
    if(profErr.code==='23505') return error('That username is already taken. Pick another and submit again.');
    return error(profErr.message);
  }

  // Upload avatar (now that we have a session). If it fails, the account still
  // exists with no picture, which is a fine fallback.
  if(file){
    try{
      const url = await uploadAvatar(user.id, file);
      await sb.from('profiles').update({ avatar_url: url }).eq('id', user.id);
    }catch{ /* keep going without a picture */ }
  }
  location.href='home.html';
}
function initSignupPage(){
  previewAvatar('avatar','avatarPreview');
  document.getElementById('signupForm').addEventListener('submit', handleSignupSubmit);
}

// ============================================================
// Login
// ============================================================
async function handleLoginSubmit(e){
  e.preventDefault();
  const email=txt('login-email');
  const password=rawPw('login-password');
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if(error) return showBanner('Invalid email or password.', true);
  location.href='home.html';
}
async function initLoginPage(){
  // already logged in? skip straight to home
  if(await currentUser()){ location.href='home.html'; return; }
  document.getElementById('loginForm').addEventListener('submit', handleLoginSubmit);
}

// ============================================================
// Home (your games)
// ============================================================
async function initHomePage(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'hiName', userId:'hiUser', avatarId:'hiAvatar' }, 'Hi!');

  const qs=new URLSearchParams(location.search);
  if(qs.get('updated')==='1') showBanner('Profile updated successfully!');
  if(qs.get('newgame')==='1'){
    showBanner(`Game "${qs.get('g')}" was created. You joined automatically!`);
    history.replaceState({},'','home.html');
  }

  document.getElementById('logoutBtn').addEventListener('click', logout);

  await renderUserGames(profile.id);
}

async function renderUserGames(myId){
  const container=document.getElementById('gamesList'); if(!container) return;
  container.innerHTML='';

  const { data: mems, error: memErr } = await sb.from('game_members').select('game_id').eq('user_id', myId);
  if(memErr){ showBanner('Could not load your games: '+memErr.message, true); return; }
  const ids=(mems||[]).map(m=>m.game_id);
  if(ids.length===0){
    const help=document.getElementById('gamesHelp');
    if(help) help.textContent="You're not in any games yet. Create or join one to get started.";
    return;
  }

  const { data: games, error } = await sb
    .from('games')
    .select('id, name, owner_id, has_password, created_at, game_members(count)')
    .in('id', ids);
  if(error){ showBanner('Could not load your games: '+error.message, true); return; }

  const ownerMap = await fetchUsernames(games.map(g=>g.owner_id));
  games.sort((a,b)=>a.name.localeCompare(b.name));

  const frag=document.createDocumentFragment();
  games.forEach(g=>{
    const count=g.game_members?.[0]?.count ?? 0;
    const isOwner = g.owner_id === myId;
    const card=document.createElement('div'); card.className='game-card';
    card.innerHTML=`
      <div class="game-title">${esc(g.name)}</div>
      <div class="game-meta">${count} member${count===1?'':'s'} &middot; Owner: @${esc(ownerMap[g.owner_id]||'?')}${g.has_password?' &middot; 🔒':''}</div>
      <div class="game-actions">
        <a class="btn" href="game.html?id=${g.id}">Enter</a>
        ${!isOwner?`<button class="btn btn-ghost" data-leave="${g.id}" data-name="${esc(g.name)}">Leave</button>`:''}
      </div>`;
    frag.appendChild(card);
  });
  container.appendChild(frag);

  container.onclick = async (e)=>{
    const btn = e.target.closest('button[data-leave]');
    if(!btn) return;
    const gameId = btn.getAttribute('data-leave');
    const gameName = btn.getAttribute('data-name') || 'this game';
    if(!confirm(`Leave "${gameName}"? Your catches will remain until the owner removes them.`)) return;
    btn.disabled = true;
    const { error } = await sb.from('game_members').delete().eq('game_id', gameId).eq('user_id', myId);
    if(error){ btn.disabled=false; return showBanner('Could not leave: '+error.message, true); }
    await renderUserGames(myId);
  };
}

// ============================================================
// Profile edit
// ============================================================
async function initProfilePage(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'pfNameTop', userId:'pfUserTop', avatarId:'pfAvatarTop' });
  document.getElementById('name').value = profile.display_name || '';
  const unameEl = document.getElementById('username'); if(unameEl) unameEl.value = profile.username || '';
  const prev=document.getElementById('avatarPreview'); if(prev && profile.avatar_url) prev.src=profile.avatar_url;
  previewAvatar('avatar','avatarPreview');
  document.getElementById('profileForm').addEventListener('submit', handleProfileSubmit);
}
async function handleProfileSubmit(e){
  e.preventDefault();
  const profile = await requireProfile(); if(!profile) return;
  const name=txt('name'); const username=txt('username');
  const pw=rawPw('password'); const pw2=rawPw('password2');
  const file=document.getElementById('avatar').files[0];
  const error=(m)=>showBanner(m, true);

  if(!name) return error('Name cannot be empty.');
  if(!username) return error('Username cannot be empty.');
  if(pw || pw2){ if(pw!==pw2) return error("Passwords don't match."); }

  const update={ display_name:name, username };
  if(file){
    try{ update.avatar_url = await uploadAvatar(profile.id, file); }
    catch(err){ return error('Could not upload profile picture: '+err.message); }
  }
  const { error: upErr } = await sb.from('profiles').update(update).eq('id', profile.id);
  if(upErr){
    if(upErr.code==='23505') return error('That username is already taken.');
    return error(upErr.message);
  }

  if(pw){
    const { error: pwErr } = await sb.auth.updateUser({ password: pw });
    if(pwErr) return error(pwErr.message);
  }
  location.href='home.html?updated=1';
}

// ============================================================
// Create game
// ============================================================
async function initCreateGamePage(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'cgNameTop', userId:'cgUserTop', avatarId:'cgAvatarTop' });
  document.getElementById('createGameForm').addEventListener('submit', handleCreateGame);
}
async function handleCreateGame(e){
  e.preventDefault();
  const profile = await requireProfile(); if(!profile) return;
  const name=txt('gameName');
  const pass=txt('gamePassword');
  const firstCatchBonus=intVal('firstCatchBonus', 0);
  const recordBonus=intVal('recordBonus', 0);
  const recordMargin=floatVal('recordMargin', 0);
  const weightRequired = document.getElementById('cgWeightRequired').checked;
  const weightUnit = document.getElementById('cgWeightUnit').value;
  const lengthRequired = document.getElementById('cgLengthRequired').checked;
  const lengthUnit = document.getElementById('cgLengthUnit').value;
  const error=(m)=>showBanner(m, true);

  if(!name) return error('Please enter a game name.');
  const hasPassword = pass.length>0;

  const { data: game, error: insErr } = await sb.from('games').insert({
    name,
    owner_id: profile.id,
    password: hasPassword ? pass : null,
    has_password: hasPassword,
    join_code: hasPassword ? pass : null,
    first_catch_bonus: firstCatchBonus,
    record_bonus: recordBonus,
    record_margin: recordMargin,
    weight_required: weightRequired,
    weight_unit: weightUnit,
    length_required: lengthRequired,
    length_unit: lengthUnit
  }).select('id, name').single();

  if(insErr){
    if(insErr.code==='23505') return error('That game name is already taken. Choose another.');
    return error(insErr.message);
  }

  // Owner joins their own game. Routed through join_game so it works even for
  // a passworded game (the owner just set the password, so they pass it here).
  const { error: joinErr } = await sb.rpc('join_game', { p_game: game.id, p_password: hasPassword ? pass : null });
  if(joinErr) return error('Game created, but joining it failed: '+joinErr.message);

  const qs=new URLSearchParams({ newgame:'1', g:game.name });
  location.href=`home.html?${qs.toString()}`;
}

// ============================================================
// Join games
// ============================================================
async function initJoinGamesPage(){
  const profile = await requireProfile(); if(!profile) return;
  fillTopbar(profile, { nameId:'jgName', userId:'jgUser', avatarId:'jgAvatar' }, 'Hi!');

  await renderJoinableGames(profile.id, '');
  const inp=document.getElementById('searchGames');
  if(inp) inp.addEventListener('input', ()=>{ renderJoinableGames(profile.id, inp.value); });
}

async function renderJoinableGames(myId, query){
  const list=document.getElementById('allGamesList'); if(!list) return;
  list.innerHTML='';
  const q=(query||'').trim().toLowerCase();

  const { data: mems } = await sb.from('game_members').select('game_id').eq('user_id', myId);
  const myIds=new Set((mems||[]).map(m=>m.game_id));

  const { data: allGames, error } = await sb
    .from('games')
    .select('id, name, owner_id, has_password, join_code, game_members(count)');
  if(error){ showBanner('Could not load games: '+error.message, true); return; }

  const games=(allGames||[])
    .filter(g=>!myIds.has(g.id) && g.name.toLowerCase().includes(q))
    .sort((a,b)=>a.name.localeCompare(b.name));

  if(games.length===0){
    const none=document.createElement('div'); none.className='muted'; none.textContent='No games found.';
    list.appendChild(none); return;
  }

  const ownerMap = await fetchUsernames(games.map(g=>g.owner_id));
  const frag=document.createDocumentFragment();
  games.forEach(g=>{
    const count=g.game_members?.[0]?.count ?? 0;
    const card=document.createElement('div'); card.className='game-card';
    card.innerHTML=`
      <div class="game-title">${esc(g.name)}</div>
      <div class="game-meta">Owner: @${esc(ownerMap[g.owner_id]||'?')} &middot; ${count} member${count===1?'':'s'}${g.has_password?' &middot; 🔒 Password':g.join_code?' &middot; 🔒 Join code':''}</div>
      <div class="game-actions">
        <button class="btn" data-join="${g.id}">Join as player</button>
        <button class="btn btn-ghost" data-view="${g.id}">Join as viewer</button>
      </div>`;
    frag.appendChild(card);
  });
  list.appendChild(frag);

  list.onclick=(e)=>{
    const joinBtn=e.target.closest('button[data-join]');
    if(joinBtn){ const g=games.find(x=>x.id===joinBtn.getAttribute('data-join')); if(g) attemptJoin(g); return; }
    const viewBtn=e.target.closest('button[data-view]');
    if(viewBtn){ const g=games.find(x=>x.id===viewBtn.getAttribute('data-view')); if(g) attemptJoinAsViewer(g); return; }
  };
}

async function attemptJoinAsViewer(game){
  const code = window.prompt(`Enter join code for "${game.name}" (leave blank if not required):`, '');
  if(code===null) return; // cancelled
  const { error } = await sb.rpc('join_as_viewer', { p_game: game.id, p_code: code.trim() || null });
  if(error) return showBanner(error.message || 'Could not join as viewer.', true);
  location.href = `game.html?id=${game.id}`;
}

async function attemptJoin(game){
  let pwd=null;
  if(game.has_password){
    pwd=window.prompt(`"${game.name}" is password protected. Enter password to join:`, '');
    if(pwd===null) return; // cancelled
    pwd=pwd.trim();
  }
  const { error } = await sb.rpc('join_game', { p_game: game.id, p_password: pwd });
  if(error) return showBanner(error.message || 'Could not join game.', true);
  location.href=`game.html?id=${game.id}`;
}

// ============================================================
// Exports
// ============================================================
// ============================================================
// Notifications (CP-51) — push subscription + per-user preferences
// ============================================================
const VAPID_PUBLIC_KEY = 'BK6gvoRbBfiriDmHv0p6CkrvmSrq3fQYF0vTF3AcBEofgBGCkihvvHkic9MHwY-bNXvsDO4aubiDdCXRJtJ4bmM';
const NOTIF_PREF_KEYS = ['challenged','vote_needed','records','new_catch','owner_review','my_submissions','lead_loss'];

function urlBase64ToUint8Array(base64String){
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g,'+').replace(/_/g,'/');
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

async function initNotifications(){
  const profile = await requireProfile(); if(!profile) return;
  const statusEl  = document.getElementById('notifStatus');
  const enableBtn = document.getElementById('notifEnableBtn');
  const prefsWrap = document.getElementById('notifPrefs');

  const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  if(!supported){
    if(statusEl)  statusEl.textContent = 'This browser can’t do push notifications. On iPhone, add CatchPoint to your Home Screen first, then open it from there.';
    if(enableBtn) enableBtn.style.display = 'none';
    if(prefsWrap) prefsWrap.style.opacity = '.5';
    return;
  }

  // Load prefs; create a default row on first visit.
  let { data: prefs } = await sb.from('notification_prefs').select('*').eq('user_id', profile.id).maybeSingle();
  if(!prefs){
    await sb.from('notification_prefs').insert({ user_id: profile.id });
    ({ data: prefs } = await sb.from('notification_prefs').select('*').eq('user_id', profile.id).maybeSingle());
  }
  NOTIF_PREF_KEYS.forEach(k=>{
    const el = document.getElementById('pref_'+k);
    if(!el) return;
    if(prefs) el.checked = prefs[k];
    el.addEventListener('change', async ()=>{
      const { error } = await sb.from('notification_prefs').update({ [k]: el.checked }).eq('user_id', profile.id);
      if(error){ el.checked = !el.checked; showBanner('Could not save preference: '+error.message, true); }
    });
  });

  const reg = await navigator.serviceWorker.ready.catch(()=>null);
  const refreshState = async ()=>{
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const on  = !!sub && Notification.permission === 'granted';
    if(statusEl) statusEl.textContent = on
      ? 'Notifications are on for this device.'
      : (Notification.permission === 'denied'
          ? 'Notifications are blocked — turn them back on in your browser settings.'
          : 'Notifications are off for this device.');
    if(enableBtn) enableBtn.textContent = on ? 'Turn off on this device' : 'Enable notifications on this device';
    if(prefsWrap) prefsWrap.style.opacity = on ? '1' : '.5';
    enableBtn._on = on;
  };
  await refreshState();

  enableBtn?.addEventListener('click', async ()=>{
    enableBtn.disabled = true;
    try{
      if(enableBtn._on){
        const sub = reg && await reg.pushManager.getSubscription();
        if(sub){ await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
      } else {
        const perm = await Notification.requestPermission();
        if(perm !== 'granted'){
          showBanner('Notification permission was not granted.', true);
        } else {
          const sub  = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
          const json = sub.toJSON();
          const { error } = await sb.from('push_subscriptions').upsert(
            { user_id: profile.id, endpoint: sub.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth },
            { onConflict: 'endpoint' });
          if(error) showBanner('Could not save subscription: '+error.message, true);
        }
      }
    } catch(err){
      showBanner('Could not update notifications: '+err.message, true);
    }
    await refreshState();
    enableBtn.disabled = false;
  });
}

window.AuthPages = {
  initLoginPage,
  initSignupPage,
  initHomePage,
  initProfilePage,
  initCreateGamePage,
  initJoinGamesPage,
  initNotifications
};

// Home (your games), create a game, and find/join games.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { del, get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Banner, useBanner } from '../banner.jsx';
import { useBodyClass } from '../game.jsx';
import { Topbar } from '../components/ui.jsx';

function LobbyPage({ children, backHome = true }) {
  useBodyClass('brand-bg');
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <Topbar>
        {backHome ? <Link className="btn btn-ghost" to="/home">Back to Home</Link>
          : <button type="button" className="btn btn-danger" onClick={async () => { await logout(); navigate('/login'); }}>Log out</button>}
      </Topbar>
      <main className="container"><div className="card"><Banner />{children}</div></main>
    </>
  );
}

const meta = (g) => `${g.members} member${g.members === 1 ? '' : 's'} · Owner: @${g.owner_username}`;

export function Home() {
  const { user } = useAuth();
  const banner = useBanner();
  const [params, setParams] = useSearchParams();
  const [games, setGames] = useState(null);
  const load = () => get('/games').then((d) => setGames(d.games)).catch((e) => banner(e.message, true));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (params.get('newgame')) banner(`Game "${params.get('newgame')}" was created. You joined automatically!`);
    else if (params.get('deleted')) banner('Game deleted.');
    else if (params.get('updated')) banner('Profile updated successfully!');
    if (params.size) setParams({}, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <LobbyPage backHome={false}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Your Games</h1>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Link className="btn btn-ghost" to="/join">Find / Join games</Link>
          <Link className="btn" to="/create">+ Create new game</Link>
        </div>
      </div>
      <p className="muted">{games && !games.length ? "You're not in any games yet. Create or join one to get started." : 'Select a game to play, or make a new one.'}</p>
      <div className="grid">
        {(games || []).map((g) => (
          <div key={g.id} className="game-card">
            <div className="game-title">{g.name}</div>
            <div className="game-meta">{meta(g)}{g.has_password ? ' · 🔒' : ''}</div>
            <div className="game-actions">
              <Link className="btn" to={`/game/${g.id}`}>Enter</Link>
              {g.owner_id !== user.id && (
                <button type="button" className="btn btn-ghost" onClick={async () => {
                  if (!window.confirm(`Leave "${g.name}"? Your catches will remain until the owner removes them.`)) return;
                  try { await del(`/games/${g.id}/membership`); banner(`Left "${g.name}".`); load(); } catch (e) { banner(e.message, true); }
                }}>Leave</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </LobbyPage>
  );
}

export function CreateGame() {
  const banner = useBanner();
  const navigate = useNavigate();
  const [f, setF] = useState({ name: '', password: '', first_catch_bonus: '0', record_bonus: '0', record_margin: '0', weight_required: true, weight_unit: 'lb', length_required: false, length_unit: 'in' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await post('/games', { ...f, first_catch_bonus: Number(f.first_catch_bonus) || 0, record_bonus: Number(f.record_bonus) || 0 });
      navigate(`/home?newgame=${encodeURIComponent(d.game.name)}`);
    } catch (err) { banner(err.message, true); setBusy(false); }
  };
  return (
    <LobbyPage>
      <h1>Create a new game</h1>
      <p className="muted">Give your game a unique name. Optionally add a password. Bonus rules below can be changed later from inside the game.</p>
      <form className="form" onSubmit={submit}>
        <div><label htmlFor="gameName">Game name</label><input id="gameName" type="text" placeholder="Summer Bass Classic" required value={f.name} onChange={set('name')} /></div>
        <div><label htmlFor="gamePassword">Password (optional)</label><input id="gamePassword" type="password" placeholder="Leave blank for no password" value={f.password} onChange={set('password')} /></div>
        <div className="section" style={{ marginTop: 6 }}>
          <h2 style={{ marginTop: 0 }}>Bonus rules</h2>
          <div><label htmlFor="fcb">First-catch bonus (points)</label><input id="fcb" type="number" min="0" step="1" value={f.first_catch_bonus} onChange={set('first_catch_bonus')} />
            <p className="small">Awarded to the first person to catch a given species in this game.</p></div>
          <div><label htmlFor="rb">Record bonus (points)</label><input id="rb" type="number" min="0" step="1" value={f.record_bonus} onChange={set('record_bonus')} />
            <p className="small">Awarded each time someone sets a new weight record for a species.</p></div>
          <div><label htmlFor="rm">Record margin ({f.weight_unit})</label><input id="rm" type="number" min="0" step="0.1" value={f.record_margin} onChange={set('record_margin')} />
            <p className="small">How much a catch must beat the current record by to count as a new record. 0 means any catch that ties or beats it counts.</p></div>
        </div>
        <div className="section" style={{ marginTop: 6 }}>
          <h2 style={{ marginTop: 0 }}>Catch fields</h2>
          <p className="small">Which fields anglers must fill in, and the units shown. Editable later from manage.</p>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <label className="check"><input type="checkbox" checked={f.weight_required} onChange={set('weight_required')} /> Weight required</label>
            <label className="check">Weight unit <select style={{ width: 'auto' }} value={f.weight_unit} onChange={set('weight_unit')}><option value="lb">lb</option><option value="kg">kg</option></select></label>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
            <label className="check"><input type="checkbox" checked={f.length_required} onChange={set('length_required')} /> Length required</label>
            <label className="check">Length unit <select style={{ width: 'auto' }} value={f.length_unit} onChange={set('length_unit')}><option value="in">in</option><option value="cm">cm</option></select></label>
          </div>
        </div>
        <button className="btn" type="submit" disabled={busy}>Create game</button>
      </form>
    </LobbyPage>
  );
}

export function JoinGames() {
  const banner = useBanner();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [games, setGames] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => get(`/games/browse?q=${encodeURIComponent(q)}`).then((d) => setGames(d.games)).catch((e) => banner(e.message, true)), 200);
    return () => clearTimeout(t);
  }, [q, banner]);

  const join = async (g, viewer) => {
    let secret = '';
    if (viewer ? (g.has_join_code || g.has_password) : g.has_password) {
      secret = window.prompt(viewer ? `Enter the join code for "${g.name}":` : `Enter the password for "${g.name}":`);
      if (secret === null) return;
    }
    try {
      await post(`/games/${g.id}/${viewer ? 'view' : 'join'}`, viewer ? { code: secret } : { password: secret });
      navigate(`/game/${g.id}`);
    } catch (e) { banner(e.message, true); }
  };
  return (
    <LobbyPage>
      <h1 style={{ marginBottom: 8 }}>Find / Join games</h1>
      <div className="search-bar"><input type="text" placeholder="Search game names..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search games" /></div>
      <p className="muted">Browse games or enter passworded ones.</p>
      <div className="grid">
        {games && !games.length && <div className="muted">No games found.</div>}
        {(games || []).map((g) => (
          <div key={g.id} className="game-card">
            <div className="game-title">{g.name}</div>
            <div className="game-meta">Owner: @{g.owner_username} · {g.members} member{g.members === 1 ? '' : 's'}{g.has_password ? ' · 🔒 Password' : g.has_join_code ? ' · 🔒 Join code' : ''}</div>
            <div className="game-actions">
              <button type="button" className="btn" onClick={() => join(g, false)}>Join as player</button>
              <button type="button" className="btn btn-ghost" onClick={() => join(g, true)}>Join as viewer</button>
            </div>
          </div>
        ))}
      </div>
    </LobbyPage>
  );
}

export { LobbyPage };

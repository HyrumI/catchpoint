// Shared state for every page inside one game: the game row, your role, your
// in-game settings, and the catch popup (opened with ?catch=<id> on any game page).
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Outlet, useParams, useSearchParams } from 'react-router';
import { get } from './api.js';
import { Topbar } from './components/ui.jsx';
import { Banner } from './banner.jsx';
import CatchModal from './components/CatchModal.jsx';

const GameContext = createContext(null);
export const useGame = () => useContext(GameContext);

export function useBodyClass(cls) {
  useEffect(() => {
    if (!cls) return undefined;
    document.body.classList.add(cls);
    return () => document.body.classList.remove(cls);
  }, [cls]);
}

export function GameShell() {
  const { gid } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);         // bump to make pages reload their data
  const [params, setParams] = useSearchParams();

  const reload = useCallback(() => {
    get(`/games/${gid}`).then((d) => { setState(d); setError(null); }).catch((e) => setError(e.message));
  }, [gid]);
  useEffect(reload, [reload]);
  const refresh = useCallback(() => { setVersion((v) => v + 1); reload(); }, [reload]);

  // Your game background photo behind every in-game page.
  const bg = state?.me?.background_url;
  useEffect(() => {
    if (!bg) return undefined;
    document.body.classList.add('has-game-bg');
    document.body.style.setProperty('--game-bg', `url("${bg}")`);
    return () => { document.body.classList.remove('has-game-bg'); document.body.style.removeProperty('--game-bg'); };
  }, [bg]);

  const catchId = params.get('catch');
  const openCatch = useCallback((id) => setParams((p) => { p.set('catch', id); return p; }, { replace: true }), [setParams]);
  const [dirty, setDirty] = useState(false);
  const closeCatch = useCallback(() => {
    setParams((p) => { p.delete('catch'); return p; }, { replace: true });
    if (dirty) { setDirty(false); refresh(); }
  }, [setParams, dirty, refresh]);

  if (error) {
    return (
      <>
        <Topbar><Link className="btn btn-ghost" to="/home">Home</Link></Topbar>
        <main className="container"><div className="card"><div className="banner err">{error}</div></div></main>
      </>
    );
  }
  if (!state) return <div className="app-loading">Loading…</div>;

  const value = { ...state, gid, version, refresh, reload, openCatch };
  return (
    <GameContext.Provider value={value}>
      <Outlet />
      {catchId && <CatchModal catchId={catchId} onClose={closeCatch} onChange={() => setDirty(true)} />}
    </GameContext.Provider>
  );
}

// Standard in-game page frame: top bar with back + Home, then a card.
export function GamePage({ back, children }) {
  return (
    <>
      <Topbar>
        {back && <Link className="btn btn-ghost" to={back} aria-label="Back" title="Back">←</Link>}
        <Link className="btn btn-ghost" to="/home">Home</Link>
      </Topbar>
      <main className="container">
        <div className="card">
          <Banner />
          {children}
        </div>
      </main>
    </>
  );
}

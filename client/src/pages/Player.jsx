// A player's page in one game: stats, favorites, collection, trips, and their
// catches with a calendar + search filter. On your own page you can edit,
// favorite, ask the owner to value a fish, or appeal a rejected species.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';
import { formatDuration, formatTime, measureText, nameOf, shuffle } from '../format.js';
import { Avatar, Carousel, CatchLabel, Pagination, SpeciesCollection } from '../components/ui.jsx';
import { SpeciesModal } from '../components/SpeciesModals.jsx';
import { useBoard } from './Game.jsx';

const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const PAGE = 5;

export default function Player() {
  const { uid } = useParams();
  const { user } = useAuth();
  const { gid, game, openCatch, version } = useGame();
  const banner = useBanner();
  const [params] = useSearchParams();
  const { board, error, load } = useBoard();
  const [speciesId, setSpeciesId] = useState(null);
  const [mine, setMine] = useState({ requests: [], appeals: [] });
  const [trips, setTrips] = useState([]);
  const [search, setSearch] = useState('');
  const [day, setDay] = useState(null);
  const [page, setPage] = useState(0);
  const isSelf = uid === user.id;

  const loadMine = useCallback(() => { if (isSelf) get(`/games/${gid}/my-requests`).then(setMine).catch(() => {}); }, [gid, isSelf]);
  useEffect(() => { loadMine(); }, [loadMine, version]);
  useEffect(() => { get(`/games/${gid}/trips?user=${uid}`).then((d) => setTrips(d.trips)).catch(() => {}); }, [gid, uid, version]);
  useEffect(() => {
    if (isSelf && params.get('pending') === '1') banner('Catch submitted. The species is awaiting pricing by the owner; it will count once priced.');
  }, [isSelf, params, banner]);

  const theirs = useMemo(() => (board ? board.catches.filter((c) => c.user_id === uid) : []), [board, uid]);

  if (error) return <GamePage back={`/game/${gid}`}><div className="banner err">{error}</div></GamePage>;
  if (!board) return <GamePage back={`/game/${gid}`}><div className="muted">Loading…</div></GamePage>;

  const prof = board.profiles[uid];
  if (!prof) return <GamePage back={`/game/${gid}`}><div className="muted">Player not found.</div></GamePage>;
  const lb = board.leaderboard.find((l) => l.user_id === uid) || { score: 0, total: 0, species_count: 0, biggest: null };

  const q = search.trim().toLowerCase();
  const filtered = theirs.filter((c) => {
    if (day && dayKey(c.caught_at) !== day) return false;
    if (!q) return true;
    return [c.species?.name, c.bait, c.location].some((v) => v && v.toLowerCase().includes(q));
  });
  const pages = Math.ceil(filtered.length / PAGE);
  const shown = filtered.slice(page * PAGE, (page + 1) * PAGE);
  const reqStatus = Object.fromEntries(mine.requests.map((r) => [r.species_id, r.status]));

  const act = async (fn, msg) => {
    try { await fn(); if (msg) banner(msg); load(); loadMine(); } catch (e) { banner(e.message, true); }
  };

  return (
    <GamePage back={`/game/${gid}`}>
      <div className="header">
        <Avatar className="avatarPreview" src={prof.avatar_url} style={{ width: 72, height: 72, borderRadius: '50%' }} />
        <div>
          <h1 style={{ margin: 0 }}>{nameOf(prof)}</h1>
          <p className="muted" style={{ margin: 0 }}>@{prof.username}</p>
        </div>
      </div>

      <div className="stats" style={{ margin: '14px 0' }}>
        <div className="pill"><span className="pill-label">Score</span><span className="pill-value">{lb.score}</span></div>
        <div className="pill"><span className="pill-label">Species</span><span className="pill-value">{lb.species_count}</span></div>
        <div className="pill"><span className="pill-label">Catches</span><span className="pill-value">{lb.total}</span></div>
        <div className="pill"><span className="pill-label">Biggest</span><span className="pill-value">
          {lb.biggest ? `${lb.biggest.weight} ${game.weight_unit}${lb.biggest.species ? ` (${lb.biggest.species})` : ''}` : '—'}
        </span></div>
      </div>

      <PlayerCarousel catches={theirs} onOpen={openCatch} />
      <SpeciesCollection species={board.species} catches={board.catches} userId={uid} onOpen={setSpeciesId} defaultOpen={false} />
      {trips.length > 0 && <TripsPanel trips={trips} gid={gid} />}

      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: '16px 0 8px' }}>
        <h2 style={{ margin: 0 }}>Catches</h2>
        {isSelf && game.status === 'active' && <Link className="btn" to={`/game/${gid}/submit`}>+ Submit a catch</Link>}
      </div>
      <Calendar catches={theirs} selected={day} onSelect={(d) => { setDay(d); setPage(0); }} />
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <SearchBox catches={theirs} value={search} onChange={(v) => { setSearch(v); setPage(0); }} />
        <button type="button" className="btn btn-ghost" onClick={() => { setSearch(''); setDay(null); setPage(0); }}>Clear</button>
      </div>

      <div className="stack">
        {!shown.length && <div className="muted">{q || day ? 'No catches match the filter.' : 'No catches yet.'}</div>}
        {shown.map((c) => {
          const sp = c.species || {};
          const st = reqStatus[sp.id];
          return (
            <div key={c.id} className="ex-row clickable" onClick={(e) => { if (!e.target.closest('.btn')) openCatch(c.id); }}>
              <div className="ex-left">
                {c.photos[0] && <img className="ex-avatar" style={{ width: 72, height: 72 }} src={c.photos[0].url} alt="catch" />}
                <div>
                  <div><strong>{sp.name || '?'}</strong> <CatchLabel c={c} /></div>
                  <div className="muted small">{measureText(c, game)}</div>
                  <div className="muted small">{formatTime(c.caught_at)}</div>
                  {isSelf && (
                    <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <Link className="btn btn-ghost" to={`/game/${gid}/catch/${c.id}/edit`}>Edit</Link>
                      <button type="button" className="btn btn-ghost"
                        onClick={() => act(() => post(`/catches/${c.id}/favorite`, { favorite: !c.is_favorite }))}>
                        {c.is_favorite ? '★ Favorited' : '☆ Favorite'}
                      </button>
                      {sp.status === 'active' && sp.points === 0 && c.status !== 'rejected' && (
                        !st ? <button type="button" className="btn btn-ghost" onClick={() => act(() => post(`/species/${sp.id}/valuation`), 'Request sent to the owner.')}>Ask owner to value this fish</button>
                          : <span className="muted">{st === 'pending' ? 'valuation requested' : st === 'denied' ? 'valuation denied' : ''}</span>
                      )}
                      {sp.status === 'rejected' && (
                        mine.appeals.includes(sp.id) ? <span className="muted">appeal sent</span>
                          : <button type="button" className="btn btn-ghost" onClick={() => act(() => post(`/species/${sp.id}/appeal`), 'Appeal sent. The owner will review it again.')}>Appeal (once)</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {!isSelf && c.challenge?.status === 'open' && <div className="row" style={{ gap: 6 }}><button type="button" className="btn btn-ghost" onClick={() => openCatch(c.id)}>Vote</button></div>}
            </div>
          );
        })}
        <Pagination page={page} total={pages} onPage={setPage} />
      </div>
      {speciesId && <SpeciesModal speciesId={speciesId} board={board} onClose={() => setSpeciesId(null)} onChange={load} />}
    </GamePage>
  );
}

// Favorites, falling back to the 6 most recent catches with photos.
function PlayerCarousel({ catches, onOpen }) {
  const items = useMemo(() => {
    const withPhoto = catches.filter((c) => c.photos.length);
    const favs = withPhoto.filter((c) => c.is_favorite);
    const list = favs.length ? favs : withPhoto.slice(0, 6);
    return shuffle(list.map((c) => ({ id: c.id, photo: c.photos[0].url, label: `${favs.length ? '★ ' : ''}${c.species?.name || '?'}` })));
  }, [catches]);
  return <Carousel items={items} onOpen={onOpen} />;
}

function TripsPanel({ trips, gid }) {
  const [open, setOpen] = useState(false);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} style={{ margin: '10px 0 0' }}>
      <summary className="species-summary">{open ? 'Hide' : 'Show'} trips ({trips.length})</summary>
      <div className="stack" style={{ marginTop: 10 }}>
        {trips.map((t) => (
          <Link key={t.id} className="ex-row" style={{ textDecoration: 'none', color: 'inherit' }} to={`/game/${gid}/trips/${t.id}`}>
            <div className="ex-left"><div>
              <div><strong>{t.name || 'Unnamed trip'}</strong></div>
              <div className="muted small">{formatTime(t.started_at)}{t.location ? ` · ${t.location}` : ''}</div>
            </div></div>
            <div className="muted small" style={{ textAlign: 'right' }}>
              {t.catches} catch{t.catches === 1 ? '' : 'es'}
              {t.ended_at && <><br />{formatDuration((new Date(t.ended_at) - new Date(t.started_at)) / 60000)}</>}
            </div>
          </Link>
        ))}
      </div>
    </details>
  );
}

// Month calendar: days with catches are selectable and carry a count badge.
function Calendar({ catches, selected, onSelect }) {
  const counts = useMemo(() => {
    const m = new Map();
    for (const c of catches) m.set(dayKey(c.caught_at), (m.get(dayKey(c.caught_at)) || 0) + 1);
    return m;
  }, [catches]);
  const [ym, setYm] = useState(null);
  const latest = [...counts.keys()].sort().pop();
  const now = new Date();
  const [year, month] = ym || (latest ? [Number(latest.slice(0, 4)), Number(latest.slice(5, 7)) - 1] : [now.getFullYear(), now.getMonth()]);
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const nav = (delta) => { const d = new Date(year, month + delta, 1); setYm([d.getFullYear(), d.getMonth()]); };
  return (
    <div className="calendar">
      <div className="cal-head">
        <button type="button" className="btn btn-ghost cal-nav" onClick={() => nav(-1)}>‹</button>
        <span className="cal-title">{first.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</span>
        <button type="button" className="btn btn-ghost cal-nav" onClick={() => nav(1)}>›</button>
      </div>
      <div className="cal-dow">{['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d}>{d}</span>)}</div>
      <div className="cal-grid">
        {Array.from({ length: first.getDay() }, (_, i) => <div key={`e${i}`} className="cal-cell cal-empty" />)}
        {Array.from({ length: days }, (_, i) => {
          const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
          const n = counts.get(key) || 0;
          return (
            <button key={key} type="button" disabled={!n}
              className={`cal-day${n ? ' has-catch' : ''}${key === selected ? ' selected' : ''}`}
              onClick={() => onSelect(key === selected ? null : key)}>
              {i + 1}{n > 0 && <span className="cal-badge">{n}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// One type-ahead over this player's species, baits and locations.
function SearchBox({ catches, value, onChange }) {
  const [show, setShow] = useState(false);
  const items = useMemo(() => {
    const seen = new Set(), out = [];
    const add = (type, label) => {
      const k = `${type}|${label.toLowerCase()}`;
      if (label && !seen.has(k)) { seen.add(k); out.push({ type, label }); }
    };
    catches.forEach((c) => c.species && add('Species', c.species.name));
    catches.forEach((c) => c.bait?.trim() && add('Bait', c.bait.trim()));
    catches.forEach((c) => c.location?.trim() && add('Location', c.location.trim()));
    return out;
  }, [catches]);
  const q = value.trim().toLowerCase();
  const matches = show && q ? items.filter((it) => it.label.toLowerCase().includes(q)).slice(0, 8) : [];
  return (
    <div className="autocomplete" style={{ flex: 1, minWidth: 200 }}>
      <input type="text" placeholder="Search species, bait, or location…" autoComplete="off" value={value}
        onChange={(e) => { onChange(e.target.value); setShow(true); }} onFocus={() => setShow(true)}
        onBlur={() => setTimeout(() => setShow(false), 150)} />
      <div className="autocomplete-list" style={{ display: matches.length ? 'block' : 'none' }}>
        {matches.map((it) => (
          <button key={`${it.type}${it.label}`} type="button" className="autocomplete-item"
            onMouseDown={(e) => { e.preventDefault(); onChange(it.label); setShow(false); }}>
            {it.label} <span className="muted small">{it.type}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// Game home: header + actions, owner review queue, leaderboard, highlight
// photos, the species collection and the catch feed.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';
import { formatTime, nameOf, shuffle } from '../format.js';
import { Avatar, Carousel, CatchLabel, Pagination, SpeciesCollection } from '../components/ui.jsx';
import { AddSpeciesModal, SpeciesModal } from '../components/SpeciesModals.jsx';

export function useBoard() {
  const { gid, version } = useGame();
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => get(`/games/${gid}/board`).then(setBoard).catch((e) => setError(e.message)), [gid]);
  useEffect(() => { load(); }, [load, version]);
  return { board, error, load };
}

export default function Game() {
  const g = useGame();
  const { game, isOwner, isViewer, gid } = g;
  const { user } = useAuth();
  const { board, error, load } = useBoard();
  const [speciesId, setSpeciesId] = useState(null);
  const [adding, setAdding] = useState(false);
  const isActive = (game.status || 'active') === 'active';

  const bonus = [];
  if (game.first_catch_enabled !== false) bonus.push(`First-catch bonus: ${game.first_catch_bonus} pts`);
  if (game.record_enabled !== false) bonus.push(`Record bonus: ${game.record_bonus} pts · margin ${game.record_margin} ${game.weight_unit}`);
  if (game.big_fish_enabled && game.big_fish_threshold != null) bonus.push(`Big fish: +${game.big_fish_bonus} pts at ≥${game.big_fish_threshold} ${game.weight_unit}`);

  return (
    <GamePage>
      {game.status === 'paused' && <div className="banner err">This game is paused. New catches are temporarily blocked.</div>}
      {game.status === 'ended' && <div className="banner err">This game has ended. No new catches can be submitted.</div>}

      <div className="hud">
        <div className="title">
          <span>{game.name}</span>
          <span className="muted">owner @{g.owner_username}</span>
        </div>
        <div className="hud-actions">
          <Link className="btn btn-ghost" to={`/game/${gid}/my-settings`}>Settings</Link>
          {!isViewer && isActive && <Link className="btn" to={`/game/${gid}/submit`}>Submit Catch</Link>}
          {!isViewer && <Link className="btn btn-ghost" to={`/game/${gid}/player/${user.id}`}>Catches</Link>}
          {!isViewer && isActive && <Link className="btn btn-ghost" to={`/game/${gid}/trip`}>Start Trip</Link>}
          {isOwner && (
            <Link id="manageLink" className="btn btn-ghost" to={`/game/${gid}/manage`}>
              Game Management{' '}
              {g.pending_decisions > 0 && (
                <span className="bounty-chip" style={{ background: 'var(--warn)', color: '#1a1206', borderColor: 'var(--warn)' }}>{g.pending_decisions}</span>
              )}
            </Link>
          )}
        </div>
      </div>

      <p className="small" style={{ margin: '10px 0 0' }}>{bonus.length ? bonus.join(' · ') : 'No bonuses enabled.'}</p>
      {game.join_code && (
        <div style={{ margin: '8px 0 0' }}>
          <span className="muted small">Join code: </span><span className="bounty-chip" style={{ fontSize: '.85rem' }}>{game.join_code}</span>
        </div>
      )}

      {isOwner && <OwnerDecisions onChange={() => { load(); g.reload(); }} version={g.version} />}

      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 8px' }}>
        <h2 style={{ margin: 0 }}>Leaderboard</h2>
        <button type="button" className="btn btn-ghost" onClick={() => { load(); g.reload(); }}>Refresh</button>
      </div>
      {error && <div className="banner err">{error}</div>}
      {!board ? <div className="muted">Loading…</div> : (
        <>
          <Leaderboard board={board} />
          <GameCarousel board={board} />
          <SpeciesCollection species={board.species} catches={board.catches} canAdd={isOwner}
            onOpen={setSpeciesId} onAdd={() => setAdding(true)} />
          <h2 style={{ margin: '18px 0 8px' }}>Catch feed</h2>
          <Feed board={board} />
        </>
      )}
      {speciesId && board && <SpeciesModal speciesId={speciesId} board={board} onClose={() => setSpeciesId(null)} onChange={load} />}
      {adding && <AddSpeciesModal onClose={() => setAdding(false)} onAdded={load} />}
    </GamePage>
  );
}

function Leaderboard({ board }) {
  const { game, gid } = useGame();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const rows = board.leaderboard;
  if (!rows.length) return <div className="muted">No players yet.</div>;
  const shown = expanded ? rows : rows.slice(0, 3);
  return (
    <div className="stack">
      {shown.map((r, i) => {
        const p = board.profiles[r.user_id] || {};
        const extras = [];
        if (game.show_species_count) extras.push(`${r.species_count} species`);
        if (game.show_total_catches) extras.push(`${r.total} catches`);
        if (game.show_biggest_fish && r.biggest) extras.push(`biggest ${r.biggest.weight} ${game.weight_unit}`);
        if (game.show_catch_rate && r.rate != null) extras.push(`${r.rate.toFixed(1)}/hr`);
        return (
          <div key={r.user_id} className="ex-row clickable" onClick={() => navigate(`/game/${gid}/player/${r.user_id}`)}>
            <div className="ex-left" style={{ alignItems: 'center' }}>
              <div className="pill-value" style={{ width: 28, textAlign: 'center' }}>{i + 1}</div>
              <Avatar src={p.avatar_url} />
              <div>
                <div><strong>{nameOf(p)}</strong> <span className="muted">@{p.username}</span></div>
                {extras.length > 0 && <div className="muted small">{extras.join(' · ')}</div>}
              </div>
            </div>
            <div className="bounty-chip" style={{ fontSize: '1rem' }}>{r.score} pts</div>
          </div>
        );
      })}
      {rows.length > 3 && (
        <button type="button" className="btn btn-ghost" style={{ width: '100%', marginTop: 8 }} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : `Show all (${rows.length})`}
        </button>
      )}
    </div>
  );
}

// The 5 most recent catches with photos, plus every First-catch / current-Record catch.
function GameCarousel({ board }) {
  const { openCatch } = useGame();
  const items = useMemo(() => {
    const tags = {};
    for (const c of board.catches) {
      const b = c.breakdown; if (!b) continue;
      if (b.firstCatch > 0) (tags[c.id] ||= []).push('First');
      if (b.isCurrentRecord) (tags[c.id] ||= []).push('Record');
    }
    const highlightIds = Object.keys(tags);
    const recent = [];
    for (const c of board.catches) {        // newest first
      if (recent.length >= 5) break;
      if (c.status !== 'approved' || !c.photos.length) continue;
      if (!tags[c.id]) { tags[c.id] = ['Recent']; recent.push(c.id); }
    }
    const byId = Object.fromEntries(board.catches.map((c) => [c.id, c]));
    return shuffle([...recent, ...highlightIds].map((id) => {
      const c = byId[id];
      const t = tags[id];
      const sp = c.species?.name || '?';
      const label = t.length > 1 ? `${t.join(' & ')} – ${sp}` : t[0] === 'Recent' ? sp : `${t[0]} – ${sp}`;
      return { id, photo: c.photos[0]?.url, label };
    }).filter((i) => i.photo));
  }, [board]);
  return <Carousel items={items} onOpen={openCatch} />;
}

export function FeedRow({ c, board, challenged }) {
  const { game, isViewer, openCatch } = useGame();
  const p = board.profiles[c.user_id];
  const meta = [c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA'];
  if (c.length != null) meta.push(`${c.length} ${game.length_unit}`);
  return (
    <div className={`ex-row clickable${challenged ? ' ex-row--challenged' : ''}`} onClick={() => openCatch(c.id)}>
      <div className="ex-left">
        {c.photos[0] && <img className="ex-avatar" style={{ width: 64, height: 64 }} src={c.photos[0].url} alt="catch" />}
        <div>
          <div><strong>{c.species?.name || '?'}</strong> <CatchLabel c={c} /></div>
          <div className="muted small">{nameOf(p)} · {meta.join(' · ')}</div>
          <div className="muted small">{formatTime(c.caught_at)}</div>
        </div>
      </div>
      {!isViewer && c.challenge?.status === 'open' && (
        <div className="row" style={{ gap: 6 }}><button type="button" className="btn btn-ghost">Vote</button></div>
      )}
    </div>
  );
}

const FEED_PAGE = 5;
const FEED_SORTS = {
  newest: (a, b) => new Date(b.caught_at) - new Date(a.caught_at),
  oldest: (a, b) => new Date(a.caught_at) - new Date(b.caught_at),
  points: (a, b) => (b.points || 0) - (a.points || 0),
  heaviest: (a, b) => (b.weight ?? -1) - (a.weight ?? -1),
};

function Feed({ board }) {
  const [page, setPage] = useState(0);
  const [species, setSpecies] = useState('');
  const [angler, setAngler] = useState('');
  const [sort, setSort] = useState('newest');

  // Only offer species and anglers that actually appear in the feed.
  const speciesOptions = useMemo(() => {
    const m = new Map();
    for (const c of board.catches) if (c.species) m.set(c.species.id, c.species.name);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [board.catches]);
  const anglerOptions = useMemo(() => {
    const ids = [...new Set(board.catches.map((c) => c.user_id))];
    return ids.map((id) => [id, nameOf(board.profiles[id])]).sort((a, b) => a[1].localeCompare(b[1]));
  }, [board.catches, board.profiles]);

  if (!board.catches.length) return <div className="muted">No catches yet.</div>;

  const filtered = board.catches
    .filter((c) => (!species || c.species?.id === species) && (!angler || c.user_id === angler))
    .sort(FEED_SORTS[sort]);
  const pinned = filtered.filter((c) => c.status === 'challenged');
  const rest = filtered.filter((c) => c.status !== 'challenged');
  const pages = Math.ceil(rest.length / FEED_PAGE);
  const slice = rest.slice(page * FEED_PAGE, (page + 1) * FEED_PAGE);
  const filtering = species || angler;
  const change = (set) => (e) => { set(e.target.value); setPage(0); };

  return (
    <div className="stack">
      <div className="feed-filters">
        <select aria-label="Filter by species" value={species} onChange={change(setSpecies)}>
          <option value="">All species</option>
          {speciesOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Filter by angler" value={angler} onChange={change(setAngler)}>
          <option value="">All anglers</option>
          {anglerOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Sort catches" value={sort} onChange={change(setSort)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="points">Most points</option>
          <option value="heaviest">Heaviest</option>
        </select>
        {filtering && <button type="button" className="btn btn-ghost" onClick={() => { setSpecies(''); setAngler(''); setPage(0); }}>Clear</button>}
      </div>
      {filtering && <div className="muted small">{filtered.length} catch{filtered.length === 1 ? '' : 'es'} match.</div>}
      {!filtered.length && <div className="muted">No catches match these filters.</div>}
      {page === 0 && pinned.length > 0 && (
        <>
          <div className="feed-pinned-head">Under challenge ({pinned.length})</div>
          {pinned.map((c) => <FeedRow key={c.id} c={c} board={board} challenged />)}
          {slice.length > 0 && <div className="feed-divider" />}
        </>
      )}
      {slice.map((c) => <FeedRow key={c.id} c={c} board={board} />)}
      <Pagination page={page} total={pages} onPage={setPage} />
    </div>
  );
}

// Owner-only "Needs your review": pending species suggestions + valuation requests.
function OwnerDecisions({ onChange, version }) {
  const { gid } = useGame();
  const banner = useBanner();
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState({});
  const load = useCallback(() => get(`/games/${gid}/review`).then(setData).catch(() => {}), [gid]);
  useEffect(() => { load(); }, [load, version]);
  if (!data || (!data.pending.length && !data.requests.length)) return null;

  const draft = (id, key, fallback) => drafts[id]?.[key] ?? fallback;
  const setDraft = (id, key, v) => setDrafts((d) => ({ ...d, [id]: { ...d[id], [key]: v } }));
  const act = async (fn, msg) => {
    try { await fn(); if (msg) banner(msg); load(); onChange(); } catch (e) { banner(e.message, true); }
  };

  return (
    <section className="section" style={{ margin: '16px 0 0', border: '1px solid var(--brand-strong)', background: 'rgba(230,184,77,.06)' }}>
      <h2 style={{ marginTop: 0 }}>Needs your review</h2>
      {data.pending.length > 0 && (
        <section>
          <h3 style={{ margin: '0 0 6px' }}>Pending species suggestions</h3>
          <p className="small" style={{ margin: '0 0 8px' }}>Set a point value and approve, or reject. Rejected names can't be suggested again (anglers may appeal once).</p>
          <div className="stack">
            {data.pending.map((s) => (
              <div key={s.id} className="ex-row">
                <div style={{ flex: 1, display: 'grid', gap: 6 }}>
                  <input type="text" value={draft(s.id, 'name', s.name)} onChange={(e) => setDraft(s.id, 'name', e.target.value)} />
                  <span className="muted small">suggested by @{s.suggested_by_username || '?'}</span>
                </div>
                <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <input type="number" step="1" style={{ width: 90 }} value={draft(s.id, 'points', '0')} onChange={(e) => setDraft(s.id, 'points', e.target.value)} />
                  <button type="button" className="btn" onClick={() => {
                    const name = draft(s.id, 'name', s.name).trim();
                    const pts = parseInt(draft(s.id, 'points', '0'), 10);
                    if (!name) return banner('Species name cannot be empty.', true);
                    if (!Number.isFinite(pts)) return banner('Points must be a number.', true);
                    return act(() => post(`/species/${s.id}/decision`, { decision: 'approve', name, points: pts }), 'Species approved.');
                  }}>Approve</button>
                  <button type="button" className="btn btn-danger" onClick={() => act(() => post(`/species/${s.id}/decision`, { decision: 'reject' }))}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.requests.length > 0 && (
        <section style={{ marginTop: data.pending.length ? 16 : 0 }}>
          <h3 style={{ margin: '0 0 6px' }}>Valuation requests</h3>
          <p className="small" style={{ margin: '0 0 8px' }}>Approving sets the species' points for everyone (retroactively). Denying locks that one requester from asking again.</p>
          <div className="stack">
            {data.requests.map((r) => (
              <div key={r.id} className="ex-row">
                <div className="ex-left" style={{ flex: 1, alignItems: 'center' }}>
                  <strong>{r.species_name}</strong>
                  <span className="muted">currently {r.points} pts · requested by @{r.requested_by_username}</span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <input type="number" step="1" style={{ width: 90 }} value={draft(r.id, 'points', String(r.points))} onChange={(e) => setDraft(r.id, 'points', e.target.value)} />
                  <button type="button" className="btn" onClick={() => {
                    const pts = parseInt(draft(r.id, 'points', String(r.points)), 10);
                    if (!Number.isFinite(pts)) return banner('Points must be a number.', true);
                    return act(() => post(`/species-requests/${r.id}`, { decision: 'approve', points: pts }), 'Approved and valued.');
                  }}>Approve</button>
                  <button type="button" className="btn btn-danger" onClick={() => act(() => post(`/species-requests/${r.id}`, { decision: 'deny' }))}>Deny</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}

// Owner-only Game Management: game settings, catch/bonus settings with the
// reassign tool, and the player list. Form tabs save with one button and warn
// before leaving with unsaved changes.
import { useEffect, useMemo, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import { del, get, patch, post } from '../api.js';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';
import { formatTime, nameOf } from '../format.js';
import { Avatar, Pagination } from '../components/ui.jsx';
import { useBoard } from './Game.jsx';

const GAME_KEYS = ['status', 'weight_required', 'weight_unit', 'length_required', 'length_unit', 'show_species_count',
  'show_total_catches', 'show_biggest_fish', 'show_catch_rate', 'min_trip_minutes', 'join_code', 'code_visible_to_members'];
const BONUS_KEYS = ['first_catch_enabled', 'first_catch_bonus', 'record_enabled', 'record_bonus', 'record_margin',
  'big_fish_enabled', 'big_fish_bonus', 'big_fish_threshold'];

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] ?? '']));
const same = (a, b) => Object.keys(a).every((k) => String(a[k]) === String(b[k]));

export default function Manage() {
  const g = useGame();
  const { game, gid, isOwner } = g;
  const navigate = useNavigate();
  const [tab, setTab] = useState('game');
  const [form, setForm] = useState(() => pick(game, [...GAME_KEYS, ...BONUS_KEYS]));
  const saved = useMemo(() => pick(game, [...GAME_KEYS, ...BONUS_KEYS]), [game]);
  const gameDirty = !same(pick(form, GAME_KEYS), pick(saved, GAME_KEYS));
  const catchDirty = !same(pick(form, BONUS_KEYS), pick(saved, BONUS_KEYS));

  useEffect(() => { if (!isOwner) navigate(`/game/${gid}`, { replace: true }); }, [isOwner, gid, navigate]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (gameDirty || catchDirty) && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm('You have unsaved changes. Leave without saving?')) blocker.proceed(); else blocker.reset();
    }
  }, [blocker]);
  useEffect(() => {
    const warn = (e) => { if (gameDirty || catchDirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [gameDirty, catchDirty]);

  return (
    <GamePage back={`/game/${gid}`}>
      <h1>Game Management — {game.name}</h1>
      <div className="tabs" role="tablist">
        {[['game', 'Game Settings'], ['catch', 'Catch Settings'], ['players', 'Players']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'game' && <GameTab form={form} setForm={setForm} dirty={gameDirty} />}
      {tab === 'catch' && <CatchTab form={form} setForm={setForm} dirty={catchDirty} />}
      {tab === 'players' && <PlayersTab />}
    </GamePage>
  );
}

function useFields(form, setForm) {
  const check = (k, label) => (
    <label className="check"><input type="checkbox" checked={!!form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} /> {label}</label>
  );
  const input = (k, props = {}) => <input value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} />;
  const select = (k, options) => (
    <select style={{ width: 'auto' }} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return { check, input, select };
}

function SaveBar({ dirty, keys, form }) {
  const { gid, reload } = useGame();
  const banner = useBanner();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await patch(`/games/${gid}`, pick(form, keys)); banner('Settings saved.'); reload(); }
    catch (e) { banner(e.message, true); }
    finally { setBusy(false); }
  };
  return (
    <div className="row" style={{ marginTop: 16, position: 'sticky', bottom: 0, padding: '12px 0', background: 'var(--card)' }}>
      <button type="button" className="btn" disabled={!dirty || busy} onClick={save}>Save changes</button>
      <span className="muted small" style={{ marginLeft: 10, alignSelf: 'center' }}>{dirty ? 'Unsaved changes' : ''}</span>
    </div>
  );
}

function GameTab({ form, setForm, dirty }) {
  const { game, gid } = useGame();
  const banner = useBanner();
  const navigate = useNavigate();
  const [confirmName, setConfirmName] = useState('');
  const { check, input, select } = useFields(form, setForm);
  return (
    <div>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Game status</h2>
        <p className="small">Controls whether players can submit new catches. Existing catches stay viewable in every state.</p>
        <label className="check">Status {select('status', [['active', 'Active — catches allowed'], ['paused', 'Paused — entry temporarily blocked'], ['ended', 'Ended — game closed']])}</label>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Catch fields</h2>
        <p className="small">Choose which fields anglers must fill in, and the units shown.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{check('weight_required', 'Weight required')}<label className="check">Weight unit {select('weight_unit', [['lb', 'lb'], ['kg', 'kg']])}</label></div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{check('length_required', 'Length required')}<label className="check">Length unit {select('length_unit', [['in', 'in'], ['cm', 'cm']])}</label></div>
        </div>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Join code</h2>
        <p className="small">Share this code so players can find your game. Only you can change it.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <div><label htmlFor="setJoinCode">Join code</label>{input('join_code', { id: 'setJoinCode', type: 'text', placeholder: 'e.g. BASS2024', maxLength: 20 })}</div>
          {check('code_visible_to_members', 'Show code to members')}
        </div>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Leaderboard columns</h2>
        <p className="small">Score is always shown. Choose which extra columns appear on the leaderboard.</p>
        <div style={{ display: 'grid', gap: 8 }}>
          {check('show_species_count', 'Distinct species count')}
          {check('show_total_catches', 'Total catches')}
          {check('show_biggest_fish', 'Biggest fish')}
          {check('show_catch_rate', 'Catch rate (per hour)')}
        </div>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Trips</h2>
        <p className="small">Minimum trip length that counts toward the catch-rate stat. Trips shorter than this are ignored so players can't bank catches and dump them in one quick trip.</p>
        <label>Minimum trip length (minutes){input('min_trip_minutes', { type: 'number', min: 0, step: 1, style: { maxWidth: 160 } })}</label>
      </section>
      <SaveBar dirty={dirty} keys={GAME_KEYS} form={form} />
      <section className="section" style={{ marginTop: 24, borderColor: 'var(--danger)' }}>
        <h2 style={{ marginTop: 0, color: 'var(--danger)' }}>Danger zone</h2>
        <p className="small">Permanently delete this game and <strong>all</strong> data tied to it — catches, photos, members, species, scores. This cannot be undone.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <label htmlFor="deleteConfirm">Type the game name to enable deletion</label>
          <input id="deleteConfirm" type="text" placeholder="Game name" autoComplete="off" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} />
          <button type="button" className="btn btn-danger" disabled={confirmName !== game.name} onClick={async () => {
            try { await del(`/games/${gid}`, { confirm: confirmName }); navigate('/home?deleted=1'); }
            catch (e) { banner(e.message, true); }
          }}>Delete game permanently</button>
        </div>
      </section>
    </div>
  );
}

function CatchTab({ form, setForm, dirty }) {
  const { check, input } = useFields(form, setForm);
  const small = (id, label, k, props) => <div><label htmlFor={id} className="small">{label}</label>{input(k, { id, type: 'number', ...props })}</div>;
  return (
    <div>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Bonus rules</h2>
        <p className="small">Toggle each bonus on or off. Disabled bonuses award no points and show no chip.</p>
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gap: 8 }}>{check('first_catch_enabled', 'First-catch bonus')}{small('fc', 'Points', 'first_catch_bonus', { step: 1 })}</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {check('record_enabled', 'Record bonus')}
            {small('rb', 'Points', 'record_bonus', { step: 1 })}
            {small('rm', 'Record margin (lb/kg)', 'record_margin', { step: 0.1, min: 0 })}
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {check('big_fish_enabled', 'Big fish bonus')}
            <p className="small" style={{ margin: 0 }}>Any catch at or over the weight threshold earns extra points. Set a per-species override from the fish's popup on the game page (leave blank to use this default).</p>
            {small('bb', 'Points', 'big_fish_bonus', { step: 1 })}
            {small('bt', 'Game-wide weight threshold (blank = no default)', 'big_fish_threshold', { step: 0.1, min: 0, placeholder: 'e.g. 5' })}
          </div>
        </div>
      </section>
      <p className="small" style={{ margin: '18px 0 8px' }}>Species, points, big-fish thresholds and artwork are edited from the game page — tap a fish (or the <strong>+</strong> tile) in the collection grid.</p>
      <SaveBar dirty={dirty} keys={BONUS_KEYS} form={form} />
      <Reassign />
    </div>
  );
}

// Move catches to the right species; catches with no species are listed first.
function Reassign() {
  const { game } = useGame();
  const banner = useBanner();
  const { board, load } = useBoard();
  const [angler, setAngler] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [choice, setChoice] = useState({});
  if (!board) return <div className="muted">Loading…</div>;

  const active = board.species.filter((s) => s.status === 'active');
  const anglers = [...new Set(board.catches.map((c) => c.user_id))]
    .sort((a, b) => (board.profiles[a]?.username || '').localeCompare(board.profiles[b]?.username || ''));
  const q = search.trim().toLowerCase();
  const list = board.catches
    .filter((c) => (!angler || c.user_id === angler) && (!q || [c.species?.name, c.bait, c.location].some((v) => v?.toLowerCase().includes(q))))
    .sort((a, b) => (!!a.species - !!b.species) || new Date(b.caught_at) - new Date(a.caught_at));
  const pages = Math.ceil(list.length / 5);
  const shown = list.slice(page * 5, page * 5 + 5);

  const save = async (c) => {
    const v = choice[c.id];
    if (!v) return banner('Pick a species to reassign to, or remove the catch.', true);
    try {
      if (v === '__remove__') {
        if (!window.confirm('Remove this catch from the game entirely? This deletes the catch and its photo and cannot be undone.')) return undefined;
        await del(`/catches/${c.id}`);
        banner('Catch removed from the game.');
      } else {
        await post(`/catches/${c.id}/reassign`, { species_id: v });
        banner('Catch reassigned.');
      }
      setChoice((s) => ({ ...s, [c.id]: '' }));
      return load();
    } catch (e) { return banner(e.message, true); }
  };

  return (
    <section style={{ marginTop: 22, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
      <h2 style={{ margin: '0 0 8px' }}>Reassign catches</h2>
      <p className="small">Move a catch to the correct species (e.g. fix a mislabeled or rejected entry). Catches with no species are listed first. Scores update automatically.</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <select style={{ flex: 1, minWidth: 140 }} value={angler} onChange={(e) => { setAngler(e.target.value); setPage(0); }}>
          <option value="">All anglers</option>
          {anglers.map((u) => <option key={u} value={u}>@{board.profiles[u]?.username || '?'}</option>)}
        </select>
        <input type="text" placeholder="Species, bait, location…" style={{ flex: 2, minWidth: 180 }} value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
        <button type="button" className="btn btn-ghost" onClick={() => { setAngler(''); setSearch(''); setPage(0); }}>Clear</button>
      </div>
      <div className="stack">
        {!shown.length && <div className="muted">{angler || q ? 'No catches match the filter.' : 'No catches yet.'}</div>}
        {shown.map((c) => {
          const meta = [c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA'];
          if (c.length != null) meta.push(`${c.length} ${game.length_unit}`);
          return (
            <div key={c.id} className="ex-row">
              <div className="ex-left" style={{ flex: 1 }}>
                {c.photos[0] && <img className="ex-avatar" style={{ width: 64, height: 64 }} src={c.photos[0].url} alt="catch" />}
                <div>
                  <div><strong>{c.species?.name || '?'}</strong>{' '}
                    {!c.species ? <span className="muted">(no species — needs reassignment)</span> : c.species.status === 'rejected' ? <span className="muted">(rejected)</span> : null}
                  </div>
                  <div className="muted small">@{board.profiles[c.user_id]?.username || '?'} · {meta.join(' · ')}</div>
                  <div className="muted small">{formatTime(c.caught_at)}</div>
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <select value={choice[c.id] || ''} onChange={(e) => setChoice((s) => ({ ...s, [c.id]: e.target.value }))}>
                  <option value="">reassign to…</option>
                  {active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  <option value="__remove__">— Remove from game</option>
                </select>
                <button type="button" className="btn" onClick={() => save(c)}>Save</button>
              </div>
            </div>
          );
        })}
        <Pagination page={page} total={pages} onPage={setPage} />
      </div>
    </section>
  );
}

function PlayersTab() {
  const { gid, game } = useGame();
  const banner = useBanner();
  const [members, setMembers] = useState(null);
  const load = () => get(`/games/${gid}/members`).then((d) => setMembers(d.members)).catch((e) => banner(e.message, true));
  useEffect(() => { load(); }, [gid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!members) return <div className="muted" style={{ marginTop: 12 }}>Loading…</div>;
  const others = members.filter((m) => m.id !== game.owner_id);
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      {!others.length && <div className="muted">No other members yet.</div>}
      {others.map((m) => (
        <div key={m.id} className="ex-row">
          <div className="ex-left">
            <Avatar src={m.avatar_url} />
            <div>
              <div><strong>{nameOf(m)}</strong> <span className="muted small">@{m.username}</span></div>
              <div className="muted small">{m.role === 'viewer' ? 'Viewer' : 'Player'}{m.game_name ? ` · in-game: ${m.game_name}` : ''}</div>
            </div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-danger" onClick={async () => {
              if (!window.confirm(`Remove ${m.display_name || m.username} from the game? This deletes all their catches and photos.`)) return;
              try { await del(`/games/${gid}/members/${m.id}`); banner('Player removed.'); load(); } catch (e) { banner(e.message, true); }
            }}>Remove</button>
          </div>
        </div>
      ))}
    </div>
  );
}

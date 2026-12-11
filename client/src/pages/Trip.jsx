// Trips: start one, quick-add catches as they happen (time captured live),
// fill in details any time, then end the trip to submit them all.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { del, get, patch, post, toForm, compressImage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';
import { formatDuration, formatTime } from '../format.js';
import { Modal } from '../components/ui.jsx';

export default function Trip() {
  const { gid, game, isViewer } = useGame();
  const { user } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [species, setSpecies] = useState([]);
  const [start, setStart] = useState({ name: '', location: '', notes: '' });
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => get(`/games/${gid}/trips/active`).then(setData).catch((e) => banner(e.message, true)), [gid, banner]);
  useEffect(() => {
    if (isViewer) { navigate(`/game/${gid}`, { replace: true }); return; }
    load();
    get(`/games/${gid}/board`).then((b) => setSpecies(b.species.filter((s) => s.status === 'active'))).catch(() => {});
  }, [gid, isViewer, navigate, load]);

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { banner(e.message, true); } finally { setBusy(false); }
  };

  if (!data) return <GamePage back={`/game/${gid}`}><h1>Trip — {game.name}</h1><div className="muted">Loading…</div></GamePage>;
  const { trip, entries } = data;
  const incomplete = entries.filter((e) => e.missing).length;

  return (
    <GamePage back={`/game/${gid}`}>
      <h1>Trip — {game.name}</h1>
      {!trip ? (
        <div>
          <p className="muted">Start a fishing trip, then quick-add each catch as it happens — the time is
            captured live. Fill in the details as you go or all at the end, then submit them together.</p>
          {[['name', 'Trip name (optional)', 'e.g. Saturday morning bass'], ['location', 'Location (optional)', 'e.g. north dock']].map(([k, label, ph]) => (
            <div key={k} style={{ margin: '12px 0', display: 'grid', gap: 6 }}>
              <label htmlFor={`trip-${k}`}>{label}</label>
              <input id={`trip-${k}`} type="text" placeholder={ph} value={start[k]} onChange={(e) => setStart({ ...start, [k]: e.target.value })} />
            </div>
          ))}
          <div style={{ margin: '12px 0', display: 'grid', gap: 6 }}>
            <label htmlFor="trip-notes">Notes (optional)</label>
            <textarea id="trip-notes" rows={2} placeholder="conditions, plan, etc." value={start.notes} onChange={(e) => setStart({ ...start, notes: e.target.value })} />
          </div>
          <button type="button" className="btn btn-block" disabled={busy}
            onClick={() => run(async () => { await post(`/games/${gid}/trips`, start); await load(); })}>Start trip</button>
        </div>
      ) : (
        <div>
          <div className="muted small" style={{ marginBottom: 12 }}>
            <strong style={{ color: 'var(--text)', fontSize: '1rem' }}>{trip.name || 'Unnamed trip'}</strong>{' '}
            <button type="button" className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: '.78rem' }} onClick={() => {
              const nn = window.prompt('Trip name:', trip.name || '');
              if (nn !== null) run(async () => { await patch(`/trips/${trip.id}`, { name: nn.trim() }); await load(); });
            }}>Rename</button>
            <br />Started {formatTime(trip.started_at)}{trip.location ? ` · ${trip.location}` : ''}
          </div>
          <button type="button" className="btn btn-block" style={{ marginBottom: 6 }} disabled={busy}
            onClick={() => run(async () => { await post(`/trips/${trip.id}/entries`); await load(); })}>+ Quick add a catch</button>
          <p className="small muted" style={{ margin: '0 0 16px' }}>Tap each time you land one — stamps the time now, details later.</p>

          <h2 style={{ margin: '0 0 8px' }}>This trip ({entries.length})</h2>
          <div className="stack">
            {!entries.length && <div className="muted">No catches yet — tap “Quick add a catch” each time you land one.</div>}
            {entries.map((e) => {
              const bits = [];
              if (e.weight != null) bits.push(`${e.weight} ${game.weight_unit}`);
              if (e.length != null) bits.push(`${e.length} ${game.length_unit}`);
              return (
                <div key={e.id} className={`ex-row${e.missing ? ' ex-row--challenged' : ''}`}>
                  <div className="ex-left">
                    {e.photo_url ? <img className="ex-avatar" style={{ width: 56, height: 56 }} src={e.photo_url} alt="" />
                      : <div className="ex-avatar" style={{ width: 56, height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.3rem' }}>📷</div>}
                    <div>
                      <div><strong>{e.species_name || 'Needs details'}</strong>{bits.length > 0 && <> <span className="muted small">{bits.join(' · ')}</span></>}</div>
                      <div className="muted small">{formatTime(e.caught_at)}</div>
                      {e.missing ? <div className="small" style={{ color: 'var(--warn)' }}>needs: {e.missing}</div>
                        : <div className="small" style={{ color: 'var(--accent-2)' }}>ready</div>}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-ghost" onClick={() => setEditing(e)}>Edit</button>
                    <button type="button" className="btn btn-danger" aria-label="Remove" onClick={() => {
                      if (window.confirm('Remove this catch from the trip?')) run(async () => { await del(`/trip-entries/${e.id}`); await load(); });
                    }}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="small" style={{ margin: '14px 0 8px', color: !entries.length ? 'var(--muted)' : incomplete ? 'var(--warn)' : 'var(--accent-2)' }}>
            {!entries.length ? 'Ending now records a skunked trip (no catches).'
              : incomplete ? `${incomplete} catch${incomplete > 1 ? 'es' : ''} still need required details before you can submit.`
                : 'All catches ready to submit.'}
          </p>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-success" style={{ flex: 1 }} disabled={busy} onClick={() => {
              if (incomplete) return banner(`${incomplete} catch(es) still need required details — edit them before submitting.`, true);
              if (!entries.length && !window.confirm('End this trip with no catches? It will be recorded as a skunked trip.')) return undefined;
              return run(async () => { await post(`/trips/${trip.id}/end`); navigate(`/game/${gid}/player/${user.id}`); });
            }}>End trip &amp; submit all</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => {
              if (window.confirm('Discard this trip and everything logged in it? This cannot be undone.')) {
                run(async () => { await del(`/trips/${trip.id}`); navigate(`/game/${gid}`); });
              }
            }}>Discard</button>
          </div>
        </div>
      )}
      {editing && <EntryModal entry={editing} species={species} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </GamePage>
  );
}

function EntryModal({ entry, species, onClose, onSaved }) {
  const { game } = useGame();
  const banner = useBanner();
  const [f, setF] = useState({
    species_id: entry.species_id || '', other_name: '', weight: entry.weight ?? '', weight_unit: game.weight_unit,
    length: entry.length ?? '', length_unit: game.length_unit, bait: entry.bait || '', location: entry.location || '',
  });
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(entry.photo_url);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      await patch(`/trip-entries/${entry.id}`, toForm({ ...f, photo: file ? await compressImage(file) : undefined }));
      onSaved();
    } catch (e) { banner(e.message, true); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label="Edit catch">
      <h2 style={{ marginTop: 0 }}>Catch details</h2>
      <div className="muted small" style={{ marginBottom: 10 }}>{formatTime(entry.caught_at)}</div>
      <div className="form">
        <div>
          <label htmlFor="enPhoto">Photo{entry.photo_url ? '' : ' *'}</label>
          <input id="enPhoto" type="file" accept="image/*" onChange={(e) => {
            const x = e.target.files?.[0]; setFile(x || null); if (x) setPreview(URL.createObjectURL(x));
          }} />
          {preview && <img src={preview} alt="" style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 12, border: '1px solid var(--line)', marginTop: 8 }} />}
        </div>
        <div>
          <label htmlFor="enSpecies">Species</label>
          <select id="enSpecies" value={f.species_id} onChange={set('species_id')}>
            <option value="">Select a species…</option>
            {species.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {entry.species_id && !species.some((s) => s.id === entry.species_id) && <option value={entry.species_id}>{entry.species_name}</option>}
            <option value="__other__">Other (type a new one)…</option>
          </select>
        </div>
        {f.species_id === '__other__' && (
          <div><label htmlFor="enOther">New species name</label><input id="enOther" type="text" placeholder="e.g. Bluegill" value={f.other_name} onChange={set('other_name')} /></div>
        )}
        <div>
          <label htmlFor="enWeight">Weight{game.weight_required ? ' *' : ''}</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="enWeight" type="number" step="0.01" min="0" style={{ flex: 1 }} value={f.weight} onChange={set('weight')} />
            <select style={{ width: 'auto' }} value={f.weight_unit} onChange={set('weight_unit')} aria-label="Weight unit"><option value="lb">lb</option><option value="kg">kg</option><option value="oz">oz</option></select>
          </div>
        </div>
        <div>
          <label htmlFor="enLength">Length{game.length_required ? ' *' : ''}</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="enLength" type="number" step="0.01" min="0" style={{ flex: 1 }} value={f.length} onChange={set('length')} />
            <select style={{ width: 'auto' }} value={f.length_unit} onChange={set('length_unit')} aria-label="Length unit"><option value="in">in</option><option value="cm">cm</option></select>
          </div>
        </div>
        <div><label htmlFor="enBait">Bait / lure (optional)</label><input id="enBait" type="text" value={f.bait} onChange={set('bait')} /></div>
        <div><label htmlFor="enLoc">Location (optional)</label><input id="enLoc" type="text" value={f.location} onChange={set('location')} /></div>
        <button type="button" className="btn btn-block" disabled={busy} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

// Read-only trip summary; its angler can delete it (with or without its catches).
export function TripView() {
  const { tid } = useParams();
  const { gid, game } = useGame();
  const { user } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();
  const [d, setD] = useState(null);
  useEffect(() => { get(`/trips/${tid}`).then(setD).catch((e) => banner(e.message, true)); }, [tid, banner]);

  if (!d) return <GamePage back={`/game/${gid}`}><div className="muted">Loading…</div></GamePage>;
  const { trip, catches } = d;
  const meta = [formatTime(trip.started_at)];
  if (trip.ended_at) meta.push(`ended ${formatTime(trip.ended_at)}`);
  meta.push(`${trip.ended_at ? formatDuration((new Date(trip.ended_at) - new Date(trip.started_at)) / 60000) : '—'} fished`, `${catches.length} catch${catches.length === 1 ? '' : 'es'}`);
  if (trip.location) meta.push(trip.location);
  const back = `/game/${gid}/player/${trip.user_id}`;
  const remove = async (withCatches) => {
    const msg = withCatches
      ? `Delete this trip AND its ${catches.length} catch${catches.length === 1 ? '' : 'es'}? This removes them from the leaderboard and cannot be undone.`
      : 'Delete this trip? Its catches stay on the leaderboard but will no longer be grouped in a trip. This cannot be undone.';
    if (!window.confirm(msg)) return;
    try { await del(`/trips/${trip.id}${withCatches ? '?with_catches=1' : ''}`); navigate(back); }
    catch (e) { banner(e.message, true); }
  };

  return (
    <GamePage back={back}>
      <h1 style={{ marginBottom: 6 }}>{trip.name || 'Unnamed trip'}</h1>
      <div className="muted small">{meta.join(' · ')}</div>
      {trip.notes && <p style={{ margin: '8px 0 0' }}>{trip.notes}</p>}
      <h2 style={{ margin: '18px 0 8px' }}>Catches</h2>
      <div className="stack">
        {!catches.length && <div className="muted">Skunked — no catches this trip.</div>}
        {catches.map((c) => {
          const bits = [];
          if (c.weight != null) bits.push(`${c.weight} ${game.weight_unit}`);
          if (c.length != null) bits.push(`${c.length} ${game.length_unit}`);
          return (
            <Link key={c.id} className="ex-row" style={{ textDecoration: 'none', color: 'inherit' }} to={`/game/${gid}?catch=${c.id}`}>
              <div className="ex-left">
                {c.photo_url && <img className="ex-avatar" style={{ width: 56, height: 56 }} src={c.photo_url} alt="" />}
                <div>
                  <div><strong>{c.species_name || '?'}</strong>{bits.length > 0 && <> <span className="muted small">{bits.join(' · ')}</span></>}</div>
                  <div className="muted small">{formatTime(c.caught_at)}</div>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
      {trip.user_id === user.id && (
        <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
          <div className="muted small" style={{ marginBottom: 8 }}>Delete trip</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost" onClick={() => remove(false)}>Delete trip only (keep catches)</button>
            {catches.length > 0 && <button type="button" className="btn btn-danger" onClick={() => remove(true)}>Delete trip + {catches.length} catch{catches.length === 1 ? '' : 'es'}</button>}
          </div>
        </div>
      )}
    </GamePage>
  );
}

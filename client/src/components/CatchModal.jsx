// Catch detail popup: photos, points, and the challenge / vote / defend flow.
import { useCallback, useEffect, useState } from 'react';
import { get, post, toForm, compressImage } from '../api.js';
import { useBanner } from '../banner.jsx';
import { useAuth } from '../auth.jsx';
import { useGame } from '../game.jsx';
import { formatTime, measureText } from '../format.js';
import { CatchLabel, Modal } from './ui.jsx';

export default function CatchModal({ catchId, onClose, onChange }) {
  const { user } = useAuth();
  const { gid, game, isViewer } = useGame();
  const banner = useBanner();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [defend, setDefend] = useState(null);

  const load = useCallback(() => {
    get(`/catches/${catchId}`).then(setD).catch((e) => setError(e.message));
  }, [catchId]);
  useEffect(load, [load]);

  const act = async (fn, okMsg) => {
    setBusy(true);
    try { await fn(); onChange(); if (okMsg) banner(okMsg); load(); }
    catch (e) { banner(e.message, true); }
    finally { setBusy(false); }
  };

  let body;
  if (error) body = <div className="muted">{error}</div>;
  else if (!d || d.catch.game_id !== gid) body = <div className="muted">Loading…</div>;
  else {
    const c = d.catch;
    const ch = c.challenge;
    const isSubmitter = c.user_id === user.id;
    const myVote = d.votes.find((v) => v.user_id === user.id)?.vote || null;
    const keep = d.votes.filter((v) => v.vote === 'keep').length;
    const remove = d.votes.filter((v) => v.vote === 'remove').length;
    let challenge;
    if (!ch) {
      challenge = c.status === 'approved' && !isSubmitter && !isViewer ? (
        <>
          <button type="button" className="btn btn-danger" disabled={busy}
            onClick={() => act(() => post(`/catches/${c.id}/challenge`))}>Challenge this catch</button>
          <p className="small">Opens a vote. Everyone votes keep or remove; a catch can be challenged only once.</p>
        </>
      ) : <p className="muted">No challenge on this catch.</p>;
    } else if (ch.status === 'open') {
      challenge = (
        <div className="section">
          <h2 style={{ marginTop: 0 }}>Challenge open</h2>
          <p>Keep {keep} · Remove {remove} · {d.votes.length} of {d.voters} voted</p>
          {!isViewer && <p className="small">Your vote: {myVote ? <strong>{myVote}</strong> : 'not yet'}</p>}
          {!isViewer && <div className="row" style={{ gap: 8 }}>
            <button type="button" className={`btn ${myVote === 'keep' ? 'btn-success' : ''}`} disabled={busy}
              onClick={() => act(() => post(`/challenges/${ch.id}/vote`, { vote: 'keep' }))}>Keep</button>
            <button type="button" className={`btn ${myVote === 'remove' ? 'btn-danger' : ''}`} disabled={busy}
              onClick={() => act(() => post(`/challenges/${ch.id}/vote`, { vote: 'remove' }))}>Remove</button>
          </div>}
          {d.isOwner && (
            <div style={{ marginTop: 12 }}>
              <p className="small">Owner decision (breaks ties or closes early) — currently <strong>{keep} keep</strong> vs <strong>{remove} remove</strong>:</p>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-success" disabled={busy}
                  onClick={() => act(() => post(`/challenges/${ch.id}/decide`, { result: 'keep' }))}>Decide: keep</button>
                <button type="button" className="btn btn-danger" disabled={busy}
                  onClick={() => act(() => post(`/challenges/${ch.id}/decide`, { result: 'remove' }))}>Decide: remove</button>
              </div>
            </div>
          )}
          {isSubmitter && (
            <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
              <label htmlFor="defendPhoto">Add a photo to defend this catch</label>
              <input id="defendPhoto" type="file" accept="image/*" onChange={(e) => setDefend(e.target.files[0] || null)} />
              <button type="button" className="btn" style={{ marginTop: 8 }} disabled={busy}
                onClick={() => {
                  if (!defend) return banner('Choose a photo first.', true);
                  return act(async () => post(`/catches/${c.id}/photos`, toForm({ photo: await compressImage(defend) })), 'Photo added.');
                }}>Add photo</button>
            </div>
          )}
        </div>
      );
    } else {
      challenge = (
        <div className="section">
          <h2 style={{ marginTop: 0 }}>Challenge resolved</h2>
          <p>{ch.result === 'keep' ? 'Kept' : 'Removed'} {ch.resolved_by === 'owner' ? '(owner decision)' : '(by vote)'}.</p>
        </div>
      );
    }
    body = (
      <>
        <div><strong style={{ fontSize: '1.2rem' }}>{c.species?.name || '?'}</strong> <CatchLabel c={c} /></div>
        <div className="muted small" style={{ margin: '4px 0' }}>
          by @{d.angler?.username || '?'} · {measureText(c, game)} · {formatTime(c.caught_at)}
          {c.time_manual && <> · <span title="Time entered by hand: no bonuses">manual time</span></>}
        </div>
        {c.photos.map((p) => (
          <img key={p.id} src={p.url} alt="catch" style={{ width: '100%', maxWidth: 320, borderRadius: 12, margin: '6px 0', display: 'block' }} />
        ))}
        <div style={{ marginTop: 12 }}>{challenge}</div>
      </>
    );
  }
  return <Modal onClose={onClose} label="Catch detail">{body}</Modal>;
}

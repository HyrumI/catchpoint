// "Fish Dex" popups: species detail (stats + owner inline editing) and Add species.
import { useMemo, useState } from 'react';
import { del, patch, post, toForm, compressImage } from '../api.js';
import { useBanner } from '../banner.jsx';
import { useGame } from '../game.jsx';
import { FISH_CATALOG, catalogDesc, exactCatalogMatch, matchCatalogByName } from '../fishCatalog.js';
import { MONTH_NAMES, nameOf } from '../format.js';
import { FishArt, Modal } from './ui.jsx';

function roundedHourLabel(d) {
  const h = (d.getHours() + (d.getMinutes() >= 30 ? 1 : 0)) % 24;   // 7:20 -> 7:00, 7:40 -> 8:00
  return `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
}

// Every key tied for the highest count: { keys, n } or null.
function topOf(map) {
  let n = 0;
  for (const v of map.values()) n = Math.max(n, v);
  if (!n) return null;
  return { keys: [...map].filter(([, v]) => v === n).map(([k]) => k), n };
}

function StatRow({ icon, label, top, fmt = (k) => k }) {
  let val = <span className="muted">—</span>;
  if (top) {
    const names = top.keys.map(fmt).sort((a, b) => a.localeCompare(b));
    val = <>{names.join(', ')} <span className="muted">({names.length > 1 ? `${top.n} each` : top.n})</span></>;
  }
  return (
    <div className="species-stat">
      <span className="species-stat-ico">{icon}</span>
      <span className="species-stat-label">{label}</span>
      <span className="species-stat-val">{val}</span>
    </div>
  );
}

export function SpeciesModal({ speciesId, board, onClose, onChange }) {
  const { isOwner } = useGame();
  const banner = useBanner();
  const sp = board.species.find((s) => s.id === speciesId);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');

  const catches = useMemo(() => board.catches.filter((c) => c.species?.id === speciesId && c.status === 'approved'), [board, speciesId]);
  if (!sp) return <Modal onClose={onClose} label="Species detail"><div className="muted">Species not found.</div></Modal>;

  const byUser = new Map(), byLoc = new Map(), byMonth = new Map(), byHour = new Map(), byBait = new Map();
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const c of catches) {
    inc(byUser, c.user_id);
    if (c.location?.trim()) inc(byLoc, c.location.trim());
    if (c.bait?.trim()) inc(byBait, c.bait.trim());
    const d = new Date(c.caught_at);
    inc(byMonth, MONTH_NAMES[d.getMonth()]);
    if (!c.time_manual) inc(byHour, roundedHourLabel(d));
  }

  const save = async (fields, msg) => {
    try {
      await patch(`/species/${sp.id}`, fields instanceof FormData ? fields : toForm(fields));
      onChange();
      if (msg) banner(msg);
      return true;
    } catch (e) { banner(e.message, true); return false; }
  };

  const savedDesc = (sp.description || '').trim();
  const desc = savedDesc || catalogDesc(sp.catalog_key);
  const total = catches.length;

  return (
    <Modal onClose={onClose} label="Species detail">
      <div className="species-modal-head">
        <div>
          <div className="species-modal-img"><FishArt species={sp} /></div>
          {isOwner && (
            <div className="species-art-edit">
              <select className="small" value={sp.catalog_key || ''} onChange={(e) => save({ catalog_key: e.target.value })}>
                <option value="">Custom / no catalog</option>
                {FISH_CATALOG.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
              </select>
              <label className="btn btn-ghost small" style={{ margin: 0 }}>Upload
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) await save(toForm({ image: await compressImage(f, 600, 0.85) }), 'Image updated.');
                }} />
              </label>
            </div>
          )}
        </div>
        <div className="species-modal-meta">
          {isOwner ? (
            <OwnerMeta sp={sp} save={save} />
          ) : (
            <>
              <h2 className="species-modal-name">{sp.name}</h2>
              <div className="bounty-chip">{sp.points} pts</div>
            </>
          )}
          <div className="muted small" style={{ marginTop: 6 }}>{total} catch{total === 1 ? '' : 'es'} in this game</div>
        </div>
      </div>

      {total === 0 ? (
        <div className="muted small" style={{ margin: '12px 0' }}>No catches of this fish in this game yet.</div>
      ) : (
        <div className="species-stats-grid">
          <StatRow icon="🏆" label="Top angler" top={topOf(byUser)} fmt={(uid) => nameOf(board.profiles[uid])} />
          <StatRow icon="📍" label="Caught most at" top={topOf(byLoc)} />
          <StatRow icon="🗓️" label="Best month" top={topOf(byMonth)} />
          <StatRow icon="🕐" label="Best time" top={topOf(byHour)} />
          <StatRow icon="🎣" label="Top bait/lure" top={topOf(byBait)} />
        </div>
      )}

      <details className="species-info" open>
        <summary className="species-summary">Info</summary>
        {editingDesc ? (
          <>
            <textarea rows={5} style={{ width: '100%', marginTop: 8 }} placeholder="Describe this fish…" value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)} />
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn small" onClick={async () => {
                if (await save({ description: descDraft.trim() }, 'Description saved.')) setEditingDesc(false);
              }}>Save</button>{' '}
              <button type="button" className="btn btn-ghost small" onClick={() => setEditingDesc(false)}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            {desc ? <p className="species-desc">{desc}</p>
              : <p className="muted small" style={{ margin: '8px 0 0' }}>No description yet.{isOwner ? ' Add one below.' : ''}</p>}
            {isOwner && (
              <div style={{ marginTop: 10 }}>
                <button type="button" className="btn btn-ghost small" onClick={() => { setDescDraft(savedDesc); setEditingDesc(true); }}>
                  {desc ? 'Edit description' : 'Add description'}
                </button>
              </div>
            )}
          </>
        )}
      </details>

      {isOwner && (
        <div className="species-owner-danger">
          <button type="button" className="btn btn-danger small" onClick={async () => {
            const n = board.catches.filter((c) => c.species?.id === sp.id).length;
            const msg = n
              ? `Remove ${sp.name}? Its ${n} catch${n === 1 ? '' : 'es'} will move to the Reassign pool (unscored until reassigned).`
              : `Remove ${sp.name}? It has no catches and will be deleted.`;
            if (!window.confirm(msg)) return;
            try { await del(`/species/${sp.id}`); banner('Species removed.'); onChange(); onClose(); }
            catch (e) { banner(e.message, true); }
          }}>Remove species</button>
        </div>
      )}
    </Modal>
  );
}

// Owner's inline auto-saving name / points / big-fish fields.
function OwnerMeta({ sp, save }) {
  const [name, setName] = useState(sp.name);
  const [points, setPoints] = useState(String(sp.points));
  const [big, setBig] = useState(sp.big_fish_threshold ?? '');
  return (
    <>
      <input className="species-name-input" aria-label="Species name" value={name} onChange={(e) => setName(e.target.value)}
        onBlur={async () => {
          const v = name.trim();
          if (!v || v === sp.name) { setName(sp.name); return; }
          if (!(await save({ name: v }, 'Name saved.'))) setName(sp.name);
        }} />
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        <label className="muted small" style={{ flexDirection: 'row', gap: 4, alignItems: 'center', display: 'flex' }}>pts
          <input type="number" step="1" style={{ width: 76 }} value={points} onChange={(e) => setPoints(e.target.value)}
            onBlur={async () => {
              const v = parseInt(points, 10);
              if (!Number.isFinite(v) || v === sp.points) { setPoints(String(sp.points)); return; }
              if (!(await save({ points: v }, 'Points saved.'))) setPoints(String(sp.points));
            }} />
        </label>
        <label className="muted small" style={{ flexDirection: 'row', gap: 4, alignItems: 'center', display: 'flex' }}>big fish ≥
          <input type="number" step="0.1" style={{ width: 84 }} placeholder="default" value={big} onChange={(e) => setBig(e.target.value)}
            onBlur={async () => {
              const v = big === '' ? null : Number(big);
              const cur = sp.big_fish_threshold == null ? null : Number(sp.big_fish_threshold);
              if (v === cur || (v !== null && !Number.isFinite(v))) return;
              if (!(await save({ big_fish_threshold: v ?? '' }, 'Big-fish threshold saved.'))) setBig(sp.big_fish_threshold ?? '');
            }} />
        </label>
      </div>
    </>
  );
}

export function AddSpeciesModal({ onClose, onAdded }) {
  const { gid } = useGame();
  const banner = useBanner();
  const [name, setName] = useState('');
  const [points, setPoints] = useState('0');
  const [catalogKey, setCatalogKey] = useState('');
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState(null);
  const [showList, setShowList] = useState(false);
  const [busy, setBusy] = useState(false);
  const matches = showList ? matchCatalogByName(name) : [];
  const artUrl = fileUrl || (catalogKey ? `/assets/fish/${catalogKey}.png` : '/assets/fish/default.png');

  const onName = (v) => {
    setName(v);
    setShowList(true);
    setCatalogKey(exactCatalogMatch(v)?.key || '');   // typing a full catalog name applies its art
  };

  const add = async () => {
    if (!name.trim()) return banner('Enter a species name.', true);
    setBusy(true);
    try {
      await post(`/games/${gid}/species`, toForm({
        name: name.trim(), points: parseInt(points, 10) || 0,
        catalog_key: file ? undefined : catalogKey || undefined,
        image: file ? await compressImage(file, 600, 0.85) : undefined,
      }));
      banner(`Added ${name.trim()}.`);
      onAdded();
      onClose();
    } catch (e) { banner(e.message, true); }
    finally { setBusy(false); }
  };

  return (
    <Modal onClose={onClose} label="Add a species">
      <h2 style={{ margin: '0 0 6px' }}>Add a species</h2>
      <p className="small" style={{ margin: '0 0 12px' }}>Type a species name — matching suggested fish show up to pick from. No match (or no suggested pick) uses the default silhouette. Upload your own image to override the art. Points can be 0 or negative.</p>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div className="species-art-pick">
          <div className="fish-thumb"><img className="fish-art" src={artUrl} alt="" /></div>
          <label className="btn btn-ghost small" style={{ margin: 0 }}>Upload image
            <input type="file" accept="image/*" hidden onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setFile(f);
              setFileUrl(f ? URL.createObjectURL(f) : null);
            }} />
          </label>
        </div>
        <div className="autocomplete" style={{ flex: 1, minWidth: 200 }}>
          <input type="text" placeholder="Species name" autoComplete="off" autoFocus value={name}
            onChange={(e) => onName(e.target.value)} onBlur={() => setTimeout(() => setShowList(false), 150)} />
          <div className="autocomplete-list" style={{ display: matches.length ? 'block' : 'none' }}>
            {matches.map((f) => (
              <button key={f.key} type="button" className="autocomplete-item"
                onMouseDown={(e) => { e.preventDefault(); setName(f.name); setCatalogKey(f.key); setShowList(false); }}>{f.name}</button>
            ))}
          </div>
        </div>
        <label className="muted small" style={{ flexDirection: 'row', gap: 4, alignItems: 'center', display: 'flex' }}>pts
          <input type="number" step="1" style={{ width: 90 }} value={points} onChange={(e) => setPoints(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
        <button type="button" className="btn" disabled={busy} onClick={add}>Add species</button>
      </div>
    </Modal>
  );
}

// Submit a catch, or edit one of yours (same form; edit adds photos and can delete).
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { del, get, patch, post, toForm, compressImage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';
import { toLocalInput } from '../format.js';
import { usePreview } from '../components/ui.jsx';

export default function CatchForm() {
  const { cid } = useParams();
  const editing = !!cid;
  const { gid, game, isViewer } = useGame();
  const { user } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();

  const [species, setSpecies] = useState([]);
  const [sugg, setSugg] = useState({ baits: [], locations: [] });
  const [existing, setExisting] = useState(null);
  const [f, setF] = useState({ species_id: '', other_name: '', weight: '', weight_unit: game.weight_unit, length: '', length_unit: game.length_unit, bait: '', location: '', caught_at: '' });
  const [origTime, setOrigTime] = useState('');
  const [busy, setBusy] = useState(false);
  const photo = usePreview();
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    if (isViewer || (!editing && game.status !== 'active')) { navigate(`/game/${gid}`, { replace: true }); return; }
    get(`/games/${gid}/board`).then((b) => {
      let list = b.species.filter((s) => s.status === 'active' || (editing && s.status === 'pending'));
      if (editing) {
        const c = b.catches.find((x) => x.id === cid);
        if (!c || c.user_id !== user.id) { banner('You can only edit your own catches.', true); return; }
        if (c.species && !list.some((s) => s.id === c.species.id)) list = [...list, c.species];
        setExisting(c);
        const t = toLocalInput(c.caught_at);
        setOrigTime(t);
        setF((s) => ({
          ...s, species_id: c.species?.id || '', weight: c.weight ?? '', length: c.length ?? '',
          bait: c.bait || '', location: c.location || '', caught_at: t,
        }));
      }
      setSpecies(list.sort((a, b) => a.name.localeCompare(b.name)));
    }).catch((e) => banner(e.message, true));
    get(`/games/${gid}/catches/suggestions`).then(setSugg).catch(() => {});
  }, [gid, cid, editing, isViewer, game.status, navigate, user.id, banner]);

  const submit = async (e) => {
    e.preventDefault();
    if (!f.species_id) return banner('Pick a species.', true);
    if (f.species_id === '__other__' && !f.other_name.trim()) return banner('Type the species name.', true);
    if (game.weight_required && f.weight === '') return banner('Weight is required.', true);
    if (game.length_required && f.length === '') return banner('Length is required.', true);
    if (!editing && !photo.file) return banner('A photo is required.', true);
    let caughtAt = '';
    if (f.caught_at) {
      const t = new Date(f.caught_at);
      if (Number.isNaN(t.getTime())) return banner('Invalid catch time.', true);
      if (t > new Date()) return banner('Catch time cannot be in the future.', true);
      caughtAt = t.toISOString();
    }
    setBusy(true);
    try {
      const fields = {
        ...f, caught_at: caughtAt || undefined,
        photo: photo.file ? await compressImage(photo.file) : undefined,
      };
      if (editing) {
        fields.time_changed = f.caught_at !== origTime ? 'true' : 'false';
        await patch(`/catches/${cid}`, toForm(fields));
        navigate(`/game/${gid}/player/${user.id}`);
      } else {
        const r = await post(`/games/${gid}/catches`, toForm(fields));
        navigate(`/game/${gid}/player/${user.id}${r.pending ? '?pending=1' : ''}`);
      }
    } catch (err) {
      banner(err.message, true);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete this catch? This cannot be undone.')) return;
    try { await del(`/catches/${cid}`); navigate(`/game/${gid}/player/${user.id}`); }
    catch (err) { banner(err.message, true); }
  };

  const manual = editing ? (existing?.time_manual || f.caught_at !== origTime) : !!f.caught_at;
  return (
    <GamePage back={editing ? `/game/${gid}/player/${user.id}` : `/game/${gid}`}>
      <h1>{editing ? 'Edit catch' : 'Submit a catch'} — {game.name}</h1>
      <form className="form" onSubmit={submit}>
        {editing && existing?.photos.length > 0 && (
          <div>
            <label>Existing photos</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, marginBottom: 4 }}>
              {existing.photos.map((p) => <img key={p.id} src={p.url} alt="" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 10, border: '1px solid var(--line)' }} />)}
            </div>
          </div>
        )}
        <div>
          <label htmlFor="photo">{editing ? 'Add a photo (optional)' : 'Photo *'}</label>
          <input id="photo" type="file" accept="image/*" onChange={photo.onChange} />
          {(photo.url || !editing) && (
            <img src={photo.url || undefined} alt="" style={{ width: 160, height: 160, objectFit: 'cover', borderRadius: 12, border: '1px solid var(--line)', background: '#0a1122', marginTop: 8, display: 'block' }} />
          )}
        </div>

        <div>
          <label htmlFor="speciesSelect">Species</label>
          <select id="speciesSelect" value={f.species_id} onChange={set('species_id')}>
            {!editing && <option value="">Select a species…</option>}
            {species.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status !== 'active' ? ` (${s.status})` : ''}</option>)}
            <option value="__other__">Other (type a new one)…</option>
          </select>
        </div>
        {f.species_id === '__other__' && (
          <div>
            <label htmlFor="otherName">New species name</label>
            <input id="otherName" type="text" placeholder="e.g. Bluegill" value={f.other_name} onChange={set('other_name')} />
            <p className="small">This is sent to the game owner to approve and price.{editing ? '' : ' Your catch saves now and counts once it\'s priced.'}</p>
          </div>
        )}

        <div>
          <label htmlFor="weight">Weight{game.weight_required ? ' *' : ''}</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="weight" type="number" step="0.01" min="0" placeholder="e.g. 4.50" style={{ flex: 1 }} value={f.weight} onChange={set('weight')} />
            <select style={{ width: 'auto' }} value={f.weight_unit} onChange={set('weight_unit')} aria-label="Weight unit">
              <option value="lb">lb</option><option value="kg">kg</option><option value="oz">oz</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="length">Length{game.length_required ? ' *' : ''}</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="length" type="number" step="0.01" min="0" placeholder="optional" style={{ flex: 1 }} value={f.length} onChange={set('length')} />
            <select style={{ width: 'auto' }} value={f.length_unit} onChange={set('length_unit')} aria-label="Length unit">
              <option value="in">in</option><option value="cm">cm</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="bait">Bait / lure (optional)</label>
          <input id="bait" type="text" list="baitOptions" placeholder="e.g. green spinnerbait" value={f.bait} onChange={set('bait')} />
          <datalist id="baitOptions">{sugg.baits.map((b) => <option key={b} value={b} />)}</datalist>
        </div>
        <div>
          <label htmlFor="location">Location (optional)</label>
          <input id="location" type="text" list="locationOptions" placeholder="e.g. north dock" value={f.location} onChange={set('location')} />
          <datalist id="locationOptions">{sugg.locations.map((l) => <option key={l} value={l} />)}</datalist>
        </div>
        <div>
          <label htmlFor="catchTime">Catch time {editing ? '' : '(optional — leave blank to use now)'}</label>
          <input id="catchTime" type="datetime-local" value={f.caught_at} onChange={set('caught_at')} />
          {manual && <p className="small" style={{ color: 'var(--warn)', margin: '4px 0 0' }}>Custom catch times are ineligible for First Catch and Record bonuses.</p>}
        </div>

        <button className="btn" type="submit" disabled={busy}>{editing ? 'Save changes' : 'Submit catch'}</button>
        {editing && <button type="button" className="btn btn-danger" onClick={remove}>Delete catch</button>}
      </form>
    </GamePage>
  );
}

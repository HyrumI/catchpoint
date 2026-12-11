// Your settings inside one game: in-game name, background photo, leave game.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { del, patch, toForm, compressImage } from '../api.js';
import { useBanner } from '../banner.jsx';
import { GamePage, useGame } from '../game.jsx';

export default function MySettings() {
  const { gid, game, me, isOwner, reload } = useGame();
  const banner = useBanner();
  const navigate = useNavigate();
  const [name, setName] = useState(me.display_name || '');
  const [bgFile, setBgFile] = useState(null);
  const [bgPreview, setBgPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const shown = bgPreview || me.background_url;

  const run = async (fn, msg) => {
    setBusy(true);
    try { await fn(); banner(msg); reload(); } catch (e) { banner(e.message, true); } finally { setBusy(false); }
  };

  return (
    <GamePage back={`/game/${gid}`}>
      <h1>My Settings — {game.name}</h1>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>In-game display name</h2>
        <p className="small">Override your profile name just for this game. Leave blank to use your profile name.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          <input type="text" placeholder="Leave blank to use your profile name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} aria-label="In-game display name" />
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => patch(`/games/${gid}/members/me`, toForm({ display_name: name.trim() })), 'In-game name saved.')}>Save name</button>
        </div>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Your game background</h2>
        <p className="small">Set your own background photo for this game's pages. Only you see it — it sits behind a dark overlay so text stays readable.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          {shown && <img src={shown} alt="Your game background preview" style={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 12, border: '1px solid var(--line)' }} />}
          <input type="file" accept="image/*" aria-label="Background photo" onChange={(e) => {
            const f = e.target.files?.[0] || null; setBgFile(f); setBgPreview(f ? URL.createObjectURL(f) : null);
          }} />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={busy} onClick={() => {
              if (!bgFile) return banner('Choose an image first.', true);
              return run(async () => {
                await patch(`/games/${gid}/members/me`, toForm({ background: await compressImage(bgFile, 1600, 0.82) }));
                setBgFile(null); setBgPreview(null);
              }, 'Background saved. It shows on your game pages.');
            }}>Save background</button>
            {me.background_url && (
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => {
                if (window.confirm('Remove your game background photo?')) run(() => patch(`/games/${gid}/members/me`, toForm({ remove_background: 'true' })), 'Background removed.');
              }}>Remove</button>
            )}
          </div>
        </div>
      </section>
      <section className="section" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>Leave game</h2>
        <p className="small">Your catches will remain in the game. The owner can remove them if needed.</p>
        <button type="button" className="btn btn-danger" disabled={isOwner} title={isOwner ? "Owners can't leave their own game." : undefined} onClick={async () => {
          if (!window.confirm(`Leave "${game.name}"? Your catches will remain until the owner removes them.`)) return;
          try { await del(`/games/${gid}/membership`); navigate('/home'); } catch (e) { banner(e.message, true); }
        }}>{isOwner ? 'Leave game (owner)' : 'Leave game'}</button>
      </section>
    </GamePage>
  );
}

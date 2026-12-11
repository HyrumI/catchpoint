// Edit your profile, and turn push notifications on for this device.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { del, get, patch, post, toForm, compressImage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useBanner } from '../banner.jsx';
import { BLANK, usePreview } from '../components/ui.jsx';
import { LobbyPage } from './Lobby.jsx';

export default function Profile() {
  const { user, setUser } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();
  const avatar = usePreview(user.avatar_url);
  const [f, setF] = useState({ name: user.display_name, username: user.username, password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (f.password && f.password !== f.password2) return banner('Passwords do not match.', true);
    setBusy(true);
    try {
      const d = await patch('/auth/me', toForm({
        name: f.name, username: f.username, password: f.password || undefined,
        avatar: avatar.file ? await compressImage(avatar.file, 400, 0.85) : undefined,
      }));
      setUser(d.user);
      navigate('/home?updated=1');
    } catch (err) { banner(err.message, true); setBusy(false); }
    return undefined;
  };

  return (
    <LobbyPage>
      <div className="header">
        <img className="avatarPreview" src={avatar.url || BLANK} alt="" />
        <div><h1>Edit your profile</h1><p className="muted">Change your display name, profile picture, or password.</p></div>
      </div>
      <form className="form" onSubmit={submit}>
        <div><label htmlFor="name">Display name</label><input id="name" type="text" required value={f.name} onChange={set('name')} /></div>
        <div><label htmlFor="username">Username</label><input id="username" type="text" required value={f.username} onChange={set('username')} /></div>
        <div><label htmlFor="avatar">Profile picture (optional)</label><input id="avatar" type="file" accept="image/*" onChange={avatar.onChange} /></div>
        <div className="muted small"><strong>Password (optional):</strong> leave blank to keep your current password.</div>
        <div><label htmlFor="password">New password</label><input id="password" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} /></div>
        <div><label htmlFor="password2">Confirm new password</label><input id="password2" type="password" autoComplete="new-password" value={f.password2} onChange={set('password2')} /></div>
        <button className="btn" type="submit" disabled={busy}>Save changes</button>
      </form>
      <Notifications />
    </LobbyPage>
  );
}

const PREFS = [
  ['challenged', 'My catch is challenged'], ['vote_needed', 'A challenge needs my vote'],
  ['records', 'A new record is set (or my record is beaten)'], ['new_catch', 'A new catch is posted in my games'],
  ['owner_review', 'Owner: species/valuation items to review'], ['my_submissions', 'Decisions on my submissions'],
  ['lead_loss', 'I drop a spot on a leaderboard'],
];

function keyBytes(b64) {
  const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function Notifications() {
  const banner = useBanner();
  const [info, setInfo] = useState(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const refresh = async () => {
    if (!supported) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    setOn(!!sub && Notification.permission === 'granted');
  };
  useEffect(() => {
    get('/auth/notifications').then(setInfo).catch(() => {});
    refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      if (on) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) { await del('/auth/push-subscriptions', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      } else if ((await Notification.requestPermission()) !== 'granted') {
        banner('Notification permission was not granted.', true);
      } else {
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.vapidPublicKey) });
        await post('/auth/push-subscriptions', sub.toJSON());
      }
    } catch (e) { banner(`Could not update notifications: ${e.message}`, true); }
    await refresh();
    setBusy(false);
  };

  let status;
  if (!supported) status = 'This browser can’t do push notifications. On iPhone, add CatchPoint to your Home Screen first, then open it from there.';
  else if (info && !info.enabled) status = 'Push notifications are not set up on this server yet.';
  else if (on) status = 'Notifications are on for this device.';
  else status = Notification.permission === 'denied' ? 'Notifications are blocked — turn them back on in your browser settings.' : 'Notifications are off for this device.';
  const canToggle = supported && info?.enabled;

  return (
    <div className="section" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Notifications</h2>
      <p className="muted small">Get push notifications on this device. On iPhone, add CatchPoint to your Home Screen and open it from there first.</p>
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        {canToggle && <button type="button" className="btn" disabled={busy} onClick={toggle}>{on ? 'Turn off on this device' : 'Enable notifications on this device'}</button>}
        <span className="muted small">{status}</span>
      </div>
      {info && (
        <div style={{ display: 'grid', gap: 10, marginTop: 14, opacity: on ? 1 : 0.5 }}>
          <p className="small" style={{ margin: 0 }}>Notify me about:</p>
          {PREFS.map(([k, label]) => (
            <label key={k} className="check">
              <input type="checkbox" checked={!!info.prefs[k]} onChange={async (e) => {
                const v = e.target.checked;
                setInfo((s) => ({ ...s, prefs: { ...s.prefs, [k]: v } }));
                try { await patch('/auth/notifications', { [k]: v }); }
                catch (err) { setInfo((s) => ({ ...s, prefs: { ...s.prefs, [k]: !v } })); banner(err.message, true); }
              }} /> {label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

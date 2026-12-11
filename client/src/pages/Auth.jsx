// Login and signup (standalone cards on the branded backdrop).
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { post, toForm, compressImage } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Banner, useBanner } from '../banner.jsx';
import { useBodyClass } from '../game.jsx';
import { BLANK, usePreview } from '../components/ui.jsx';

const Brand = () => <div className="brand auth-brand"><span className="brand-name">CatchPoint</span></div>;

export function Login() {
  useBodyClass('brand-bg');
  const { user, setUser } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();
  const from = useLocation().state?.from || '/home';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={from} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { const d = await post('/auth/login', { email, password }); setUser(d.user); navigate(from, { replace: true }); }
    catch (err) { banner(err.message, true); setBusy(false); }
  };
  return (
    <>
      <div className="card intro-card">
        <Brand />
        <h1 style={{ marginBottom: 6 }}>Your fishing competition, scored live.</h1>
        <p className="muted">Turn any trip or tournament into a friendly competition — log catches, and a live leaderboard keeps score for you.</p>
        <div className="steps">
          {[
            ['Set up a game.', 'An organizer picks the species that count and what each is worth.'],
            ['Log your catches.', 'Snap a photo, pick the species, add weight/length — solo or as a trip.'],
            ['Climb the leaderboard.', 'Scores update automatically, with first-catch, record, and big-fish bonuses.'],
            ['Keep it fair.', 'Think a catch is fishy? Challenge it and let the group vote.'],
          ].map(([t, d], i) => (
            <div key={t} className="step"><span className="step-num">{i + 1}</span><div><strong>{t}</strong> <span className="muted">{d}</span></div></div>
          ))}
        </div>
      </div>
      <div className="card">
        <Banner />
        <h1>Welcome back</h1>
        <p className="muted">Log in to continue.</p>
        <form className="form" onSubmit={submit}>
          <div><label htmlFor="login-email">Email</label><input id="login-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><label htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <button className="btn btn-block" type="submit" disabled={busy}>Log In</button>
        </form>
        <hr />
        <div className="row"><span className="small">New here?</span><Link className="link" to="/signup">Create an account</Link></div>
      </div>
    </>
  );
}

export function Signup() {
  useBodyClass('brand-bg');
  const { user, setUser } = useAuth();
  const banner = useBanner();
  const navigate = useNavigate();
  const avatar = usePreview();
  const [f, setF] = useState({ name: '', username: '', email: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/home" replace />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (f.password !== f.password2) return banner('Passwords do not match.', true);
    if (f.password.length < 6) return banner('Password must be at least 6 characters.', true);
    setBusy(true);
    try {
      const d = await post('/auth/signup', toForm({
        name: f.name, username: f.username, email: f.email, password: f.password,
        avatar: avatar.file ? await compressImage(avatar.file, 400, 0.85) : undefined,
      }));
      setUser(d.user);
      navigate('/home', { replace: true });
    } catch (err) { banner(err.message, true); setBusy(false); }
    return undefined;
  };
  return (
    <div className="card">
      <Brand />
      <div className="header">
        <img className="avatarPreview" src={avatar.url || BLANK} alt="" />
        <div><h1>Create your account</h1><p className="muted">Choose a unique username and add a profile picture.</p></div>
      </div>
      <Banner />
      <form className="form" onSubmit={submit}>
        <div><label htmlFor="name">Full name</label><input id="name" type="text" placeholder="John Doe" required value={f.name} onChange={set('name')} /></div>
        <div><label htmlFor="username">Username</label><input id="username" type="text" placeholder="JohnD" required value={f.username} onChange={set('username')} /></div>
        <div><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" placeholder="you@example.com" required value={f.email} onChange={set('email')} /></div>
        <div><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="new-password" required value={f.password} onChange={set('password')} /></div>
        <div><label htmlFor="password2">Confirm password</label><input id="password2" type="password" autoComplete="new-password" required value={f.password2} onChange={set('password2')} /></div>
        <div><label htmlFor="avatar">Profile picture (optional)</label><input id="avatar" type="file" accept="image/*" onChange={avatar.onChange} /></div>
        <button className="btn btn-block" type="submit" disabled={busy}>Create account</button>
      </form>
      <hr />
      <div className="row"><span className="small">Already have an account?</span><Link className="link" to="/login">Back to login</Link></div>
    </div>
  );
}

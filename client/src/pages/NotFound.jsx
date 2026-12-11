import { Link } from 'react-router';
import { useBodyClass } from '../game.jsx';

export default function NotFound() {
  useBodyClass('brand-bg');
  return (
    <div className="card">
      <div className="brand auth-brand"><span className="brand-name">CatchPoint</span></div>
      <h1>Page not found</h1>
      <p className="muted">That page doesn’t exist.</p>
      <Link className="btn" to="/">Go to CatchPoint</Link>
    </div>
  );
}

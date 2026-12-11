import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { useAuth } from '../auth.jsx';
import { Banner } from '../banner.jsx';
import { speciesArtUrl, GENERIC_FISH } from '../fishCatalog.js';

// Sticky user bar: avatar + name link to the profile, page actions on the right.
export function Topbar({ children }) {
  const { user } = useAuth();
  return (
    <header className="topbar">
      <div className="topbar-left">
        <Link to="/profile" className="topbar-profile-link">
          <Avatar className="topbar-avatar" src={user?.avatar_url} alt="Your avatar" />
          <div className="topbar-user">
            <div className="topbar-name">{user?.display_name || 'Hi!'}</div>
            <div className="topbar-username">@{user?.username}</div>
          </div>
        </Link>
      </div>
      <div className="topbar-actions">{children}</div>
    </header>
  );
}

// No picture yet: an empty circle/square (a transparent pixel), not a broken image.
export const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
export function Avatar({ src, className = 'ex-avatar', alt = '', style }) {
  return <img className={className} src={src || BLANK} alt={src ? alt : ''} style={style} />;
}

// Overlay + card. Escape or a click on the backdrop closes it.
export function Modal({ onClose, label, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); };
  }, [onClose]);
  // Rendered on <body>: a transformed ancestor (the cards animate in) would trap position:fixed.
  return createPortal(
    <div className="modal-overlay open" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label={label}>
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>✕</button>
        <Banner />
        {children}
      </div>
    </div>,
    document.body,
  );
}

const CHIP = {
  first: { color: '#d1fae5', borderColor: '#194531' },
  record: { color: '#ffe6b0', borderColor: '#4a3410' },
  big: { color: '#bfe3ff', borderColor: '#123047' },
};

// Points chips for a catch: base + each bonus it earned, or why it scores nothing.
export function CatchLabel({ c }) {
  if (c.status === 'challenged') {
    return <span className="bounty-chip" style={{ background: 'var(--warn)', color: '#1a1206', borderColor: 'var(--warn)' }}>under challenge</span>;
  }
  if (c.status === 'rejected') return <span className="muted">removed by vote — 0 pts</span>;
  const sp = c.species;
  if (!sp) return <span className="muted">no species — 0 pts</span>;
  if (sp.status === 'pending') return <span className="muted">awaiting pricing</span>;
  if (sp.status === 'rejected') return <span className="muted">not approved — 0 pts</span>;
  if (sp.status === 'retired') return <span className="muted">retired — 0 pts</span>;
  const b = c.breakdown || { base: Number(sp.points) || 0, firstCatch: 0, record: 0, bigFish: 0 };
  return (
    <>
      <span className="bounty-chip">{b.base} pts</span>
      {b.firstCatch ? <> <span className="bounty-chip" style={CHIP.first}>+{b.firstCatch} First Catch</span></> : null}
      {b.record ? <> <span className="bounty-chip" style={CHIP.record}>+{b.record} {b.isCurrentRecord ? 'Current' : 'Previous'} Record</span></> : null}
      {b.bigFish ? <> <span className="bounty-chip" style={CHIP.big}>+{b.bigFish} Big Fish</span></> : null}
    </>
  );
}

export function FishArt({ species }) {
  return <img className="fish-art" src={speciesArtUrl(species)} alt="" loading="lazy" onError={(e) => { e.currentTarget.src = GENERIC_FISH; }} />;
}

export function Pagination({ page, total, onPage }) {
  if (total <= 1) return null;
  return (
    <div className="row" style={{ gap: 8, justifyContent: 'center', marginTop: 12 }}>
      <button type="button" className="btn btn-ghost" disabled={page === 0} onClick={() => onPage(page - 1)}>← Prev</button>
      <span className="muted small" style={{ alignSelf: 'center' }}>Page {page + 1} of {total}</span>
      <button type="button" className="btn btn-ghost" disabled={page >= total - 1} onClick={() => onPage(page + 1)}>Next →</button>
    </div>
  );
}

// Center-snap "rolodex" of photos that loops forever (the card list is
// tripled and the scroll silently jumps back into the middle copy).
export function Carousel({ items, onOpen }) {
  const ref = useRef(null);
  const n = items.length;
  useEffect(() => {
    const el = ref.current;
    if (!el || !n) return;
    const first = el.querySelector('.carousel-card');
    const unit = first.offsetWidth + 14;
    el.style.paddingInline = `${Math.max(0, Math.round((el.clientWidth - first.offsetWidth) / 2))}px`;
    el.style.scrollBehavior = 'auto';
    el.scrollLeft = n * unit;
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => e.target.classList.toggle('active', e.intersectionRatio >= 0.5));
    }, { root: el, threshold: 0.5 });
    el.querySelectorAll('.carousel-card').forEach((c) => obs.observe(c));
    const loop = () => {
      const idx = Math.round(el.scrollLeft / unit);
      if (idx < n) el.scrollLeft += n * unit;
      else if (idx >= 2 * n) el.scrollLeft -= n * unit;
    };
    let t;
    const onScroll = () => { clearTimeout(t); t = setTimeout(loop, 200); };
    const hasEnd = 'onscrollend' in window;
    el.addEventListener(hasEnd ? 'scrollend' : 'scroll', hasEnd ? loop : onScroll, { passive: true });
    return () => { obs.disconnect(); el.removeEventListener(hasEnd ? 'scrollend' : 'scroll', hasEnd ? loop : onScroll); };
  }, [items, n]);
  if (!n) return null;
  const cards = [0, 1, 2].flatMap((copy) => items.map((it) => (
    <div key={`${copy}-${it.id}`} className="carousel-card" onClick={() => onOpen(it.id)}>
      <img src={it.photo} alt="" />
      <div className="carousel-label">{it.label}</div>
    </div>
  )));
  return <div style={{ maxWidth: 510, margin: '12px auto' }}><div className="carousel" ref={ref}>{cards}</div></div>;
}

// "Fish Dex": every active species as a tile. Caught ones are in colour with a
// count, uncaught ones greyed out. Pass userId to count one player's catches.
export function SpeciesCollection({ species, catches, userId, canAdd, onOpen, onAdd, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  const list = species.filter((s) => s.status === 'active');
  if (!list.length && !canAdd) return null;
  const counts = new Map();
  for (const c of catches) {
    if (userId && c.user_id !== userId) continue;
    if (c.status !== 'approved' || !c.species || c.species.status !== 'active') continue;
    counts.set(c.species.id, (counts.get(c.species.id) || 0) + 1);
  }
  const rows = list.map((s) => ({ s, n: counts.get(s.id) || 0 }))
    .sort((a, b) => (b.n > 0) - (a.n > 0) || b.n - a.n || a.s.name.localeCompare(b.s.name));
  const caught = rows.filter((r) => r.n > 0).length;
  const key = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} style={{ margin: '12px 0 0' }}>
      <summary className="species-summary">{open ? 'Hide' : 'Show'} collection ({caught}/{list.length})</summary>
      <div style={{ marginTop: 10 }}>
        <div className="species-collection">
          {rows.map(({ s, n }) => (
            <div key={s.id} className={`fish-tile${n > 0 ? '' : ' locked'}`} role="button" tabIndex={0} title={`View ${s.name}`}
              onClick={() => onOpen(s.id)} onKeyDown={key(() => onOpen(s.id))}>
              <div className="fish-cell"><FishArt species={s} /></div>
              <div className="fish-points">{s.points} pts</div>
              <div className="fish-name">{s.name}</div>
              {n > 0 && <div className="fish-count">×{n}</div>}
            </div>
          ))}
          {canAdd && (
            <div className="fish-tile fish-tile-add" role="button" tabIndex={0} title="Add a species" onClick={onAdd} onKeyDown={key(onAdd)}>
              <div className="fish-add-plus">+</div><div className="fish-name">Add species</div>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

// File input with an image preview (the old previewAvatar helper).
export function usePreview(initial = null) {
  const [url, setUrl] = useState(initial);
  const [file, setFile] = useState(null);
  useEffect(() => () => { if (url && url.startsWith('blob:')) URL.revokeObjectURL(url); }, [url]);
  const onChange = (e) => {
    const f = e.target.files?.[0] || null;
    setFile(f);
    setUrl(f ? URL.createObjectURL(f) : initial);
  };
  return { file, url, onChange, reset: () => { setFile(null); setUrl(initial); } };
}

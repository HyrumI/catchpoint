// The old app's inline banner: one message at a time, shown at the top of the
// page's card (and inside an open modal). Cleared on navigation.
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { useLocation } from 'react-router';

const BannerContext = createContext(null);

// Each message remembers the page it was shown on and only appears there, so
// leaving the page hides it. (Clearing it in an effect on navigation would also
// wipe a message the new page sets as it loads, such as "Game deleted.")
export function BannerProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const { pathname } = useLocation();
  const path = useRef(pathname);
  path.current = pathname;
  const show = useCallback((text, isError = false) => {
    setMsg({ text, isError, path: path.current });
    if (!document.body.classList.contains('modal-open')) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  const current = msg && msg.path === pathname ? msg : null;
  return <BannerContext.Provider value={{ msg: current, show, clear: () => setMsg(null) }}>{children}</BannerContext.Provider>;
}

export const useBanner = () => useContext(BannerContext).show;

export function Banner() {
  const { msg } = useContext(BannerContext);
  if (!msg) return null;
  return <div className={`banner${msg.isError ? ' err' : ''}`} role={msg.isError ? 'alert' : 'status'}>{msg.text}</div>;
}

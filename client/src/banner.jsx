// The old app's inline banner: one message at a time, shown at the top of the
// page's card (and inside an open modal). Cleared on navigation.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router';

const BannerContext = createContext(null);

export function BannerProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const { pathname } = useLocation();
  useEffect(() => setMsg(null), [pathname]);
  const show = useCallback((text, isError = false) => {
    setMsg({ text, isError });
    if (!document.body.classList.contains('modal-open')) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  return <BannerContext.Provider value={{ msg, show, clear: () => setMsg(null) }}>{children}</BannerContext.Provider>;
}

export const useBanner = () => useContext(BannerContext).show;

export function Banner() {
  const { msg } = useContext(BannerContext);
  if (!msg) return null;
  return <div className={`banner${msg.isError ? ' err' : ''}`} role={msg.isError ? 'alert' : 'status'}>{msg.text}</div>;
}

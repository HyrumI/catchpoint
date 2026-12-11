import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { get, post } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = still checking
  useEffect(() => { get('/auth/me').then((d) => setUser(d.user)).catch(() => setUser(null)); }, []);
  const logout = useCallback(async () => { await post('/auth/logout'); setUser(null); }, []);
  return <AuthContext.Provider value={{ user, setUser, logout }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

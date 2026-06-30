// Supabase client config.
// The publishable (anon) key is safe to ship in browser code -- Row-Level
// Security on the database is what actually protects the data, not key secrecy.
const SUPABASE_URL = 'https://yuupgtjsqezwlgzlqkbp.supabase.co';
const SUPABASE_KEY = 'sb_publishable_RtFdmeA_Sy7v5-weY-NDdQ_sK9clyJM';

// The CDN library is exposed as the global `supabase`; we name our client `sb`
// so it does not shadow the library global.
const { createClient } = supabase;
window.sb = createClient(SUPABASE_URL, SUPABASE_KEY);

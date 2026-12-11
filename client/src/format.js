export const formatTime = (ts) => new Date(ts).toLocaleString();

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatDuration(mins) {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

// "Sammy" (in-game name) > display name > username.
export const nameOf = (p) => (p ? p.game_name || p.display_name || p.username || '?' : '?');

// Value for <input type="datetime-local"> from an ISO time, in local time.
export function toLocalInput(iso) {
  const d = new Date(iso);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function measureText(c, game) {
  const parts = [];
  parts.push(c.weight != null ? `${c.weight} ${game.weight_unit}` : 'NA');
  if (c.length != null) parts.push(`${c.length} ${game.length_unit}`);
  if (c.bait) parts.push(`on ${c.bait}`);
  if (c.location) parts.push(`at ${c.location}`);
  return parts.join(' · ');
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

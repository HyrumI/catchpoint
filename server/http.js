// Small helpers shared by the route files.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (msg) => new HttpError(400, msg);
export const forbidden = (msg = 'You do not have access to that.') => new HttpError(403, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A uuid route/body param, or 404 (bad ids look the same as missing rows).
export function uuid(value, msg = 'Not found.') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw notFound(msg);
  return value;
}
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

// Trimmed string with a max length. Empty -> '' (or null with { nullable: true }).
export function str(value, { max = 200, required = false, label = 'Field', nullable = false } = {}) {
  const s = value == null ? '' : String(value).trim();
  if (required && !s) throw badRequest(`${label} is required.`);
  if (s.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
  return nullable && !s ? null : s;
}

// Optional number ('' / null -> null).
export function optNum(value, label, { min = -Infinity } = {}) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw badRequest(`${label} must be a number${min === 0 ? ' (0 or more)' : ''}.`);
  return n;
}

export function int(value, label, { min = -1e6, max = 1e6 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${label} must be a whole number.`);
  return n;
}

export const bool = (v) => v === true || v === 'true' || v === '1' || v === 1 || v === 'on';

// 23505 = unique violation. Turn it into a friendly 409.
export function onUnique(msg) {
  return (err) => {
    if (err.code === '23505') throw conflict(msg);
    throw err;
  };
}

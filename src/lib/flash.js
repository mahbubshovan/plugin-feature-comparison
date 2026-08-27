/**
 * Minimal flash messages. Kept in memory with a short TTL and referenced by a
 * one-shot token in the redirect URL — avoids adding a session store to what is
 * a single-process internal tool.
 */
const store = new Map();
const TTL_MS = 60_000;

function put(type, message) {
  const token = Math.random().toString(36).slice(2, 10);
  store.set(token, { type, message, at: Date.now() });
  for (const [key, value] of store) if (Date.now() - value.at > TTL_MS) store.delete(key);
  return token;
}

function take(token) {
  if (!token) return null;
  const value = store.get(token);
  if (!value) return null;
  store.delete(token);
  return value;
}

/** Build a redirect path carrying a flash message. */
function redirect(res, path, type, message) {
  if (!message) return res.redirect(path);
  const sep = path.includes('?') ? '&' : '?';
  return res.redirect(`${path}${sep}f=${put(type, message)}`);
}

const ok = (res, path, message) => redirect(res, path, 'success', message);
const fail = (res, path, message) => redirect(res, path, 'error', message);

module.exports = { put, take, redirect, ok, fail };

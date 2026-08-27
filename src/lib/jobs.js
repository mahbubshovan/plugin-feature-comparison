/**
 * A single long-running background job (the bulk evidence scan).
 *
 * Kept in memory deliberately: this is one process, and a scan that dies with a
 * restart should simply be re-run rather than resumed from stale state. The HTTP
 * request only starts the job and returns — a full scan takes minutes and would
 * otherwise hit the proxy's request timeout.
 */
const state = {
  running: false,
  label: null,
  total: 0,
  done: 0,
  current: null,
  recorded: 0,
  flagged: 0,
  failed: [],
  startedAt: null,
  finishedAt: null,
  error: null,
};

const snapshot = () => ({ ...state, failed: [...state.failed] });

function start(label, total) {
  if (state.running) return false;
  Object.assign(state, {
    running: true, label, total, done: 0, current: null,
    recorded: 0, flagged: 0, failed: [],
    startedAt: new Date().toISOString(), finishedAt: null, error: null,
  });
  return true;
}

const progress = (patch) => Object.assign(state, patch);

function finish(error = null) {
  Object.assign(state, { running: false, current: null, finishedAt: new Date().toISOString(), error });
}

module.exports = { snapshot, start, progress, finish, isRunning: () => state.running };

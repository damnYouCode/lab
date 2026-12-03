import { nextEpisode, watchedNext } from "./progress.js";

export const STORAGE_KEY = "whatsnext.v1";
export const DEVICE_KEY = "whatsnext.device";
export const DEVICE_RE = /^[0-9a-f]{32}$/;
export const SYNC_KEY = "whatsnext.syncKey";
export const SYNC_KEY_RE = /^[0-9a-f]{64}$/;

export function emptyState() {
  return { version: 1, updatedAt: new Date().toISOString(), shows: [] };
}

export function loadState(raw) {
  if (!raw || typeof raw !== "object") return emptyState();
  const shows = Array.isArray(raw.shows) ? raw.shows.filter(s => s && s.id && s.name) : [];
  return {
    version: 1,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    shows
  };
}

export function deviceId(storage = globalThis.localStorage) {
  let d = null;
  try { d = storage && storage.getItem(DEVICE_KEY); } catch (e) { d = null; }
  if (!DEVICE_RE.test(d || "")) {
    const b = new Uint8Array(16);
    (globalThis.crypto || { getRandomValues: a => a.map((_, i) => a[i] = Math.floor(Math.random() * 256)) }).getRandomValues(b);
    d = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
    try { if (storage) storage.setItem(DEVICE_KEY, d); } catch (e) { /* ignore */ }
  }
  return d;
}


export function syncKey(storage = globalThis.localStorage) {
  let d = null;
  try { d = storage && storage.getItem(SYNC_KEY); } catch (e) { d = null; }
  if (!SYNC_KEY_RE.test(d || "")) {
    const b = new Uint8Array(32);
    (globalThis.crypto || { getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } }).getRandomValues(b);
    d = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
    try { if (storage) storage.setItem(SYNC_KEY, d); } catch (e) { /* ignore */ }
  }
  return d;
}

export function readStore(storage = globalThis.localStorage) {
  try {
    const v = JSON.parse(storage.getItem(STORAGE_KEY));
    return loadState(v);
  } catch (e) {
    return emptyState();
  }
}

export function writeStore(state, storage = globalThis.localStorage) {
  const next = { ...state, version: 1, updatedAt: state.updatedAt || new Date().toISOString() };
  try { storage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (e) { /* full */ }
  return next;
}

export function listShows(state, status) {
  return (state.shows || []).filter(s => s.status === status);
}

export function getShow(state, id) {
  return (state.shows || []).find(s => String(s.id) === String(id)) || null;
}

export function upsertShow(state, show) {
  const shows = (state.shows || []).slice();
  const i = shows.findIndex(s => String(s.id) === String(show.id));
  const row = { ...show, updatedAt: new Date().toISOString() };
  if (!row.addedAt) row.addedAt = row.updatedAt;
  if (i >= 0) shows[i] = { ...shows[i], ...row };
  else shows.push(row);
  return { ...state, shows, updatedAt: row.updatedAt };
}

export function removeShow(state, id) {
  return {
    ...state,
    shows: (state.shows || []).filter(s => String(s.id) !== String(id)),
    updatedAt: new Date().toISOString()
  };
}

export function setStatus(state, id, status, progress) {
  const cur = getShow(state, id);
  if (!cur) return state;
  const next = { ...cur, status };
  if (progress !== undefined) next.progress = progress;
  if (status === "want") next.progress = next.progress || null;
  if (status === "watching" && !nextEpisode(next)) {
    // starting a finished or empty show: begin at the first episode
    next.progress = null;
  }
  return upsertShow(state, next);
}

export function markWatchedNext(state, id) {
  const cur = getShow(state, id);
  if (!cur) return { state, finished: false, show: null };
  const result = watchedNext(cur);
  return { state: upsertShow(state, result.show), finished: result.finished, show: result.show, next: result.next };
}

/** Prefer the newer state by updatedAt. */
export function mergeStates(local, remote) {
  if (!remote || !remote.shows) return local;
  if (!local || !local.shows) return loadState(remote);
  const lt = Date.parse(local.updatedAt || 0) || 0;
  const rt = Date.parse(remote.updatedAt || 0) || 0;
  if (rt > lt) return loadState(remote);
  return local;
}

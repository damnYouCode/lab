import { nextEpisode, watchedNext } from "./progress.js";

export const STORAGE_KEY = "whatsnext.v1";
export const DEVICE_KEY = "whatsnext.device";
export const DEVICE_RE = /^[0-9a-f]{32}$/;
export const SYNC_KEY = "whatsnext.syncKey";
export const SYNC_KEY_RE = /^[0-9a-f]{64}$/;

export function emptyState() {
  return { version: 1, updatedAt: new Date().toISOString(), shows: [], tombstones: [] };
}

function timeOf(v) {
  const t = Date.parse(v || 0);
  return Number.isFinite(t) ? t : 0;
}

function asId(id) {
  return String(id);
}

function normalizeTombstones(list) {
  const map = new Map();
  for (const t of list || []) {
    if (!t || t.id == null || !t.deletedAt) continue;
    const id = asId(t.id);
    const prev = map.get(id);
    if (!prev || timeOf(t.deletedAt) >= timeOf(prev.deletedAt)) {
      map.set(id, { id, deletedAt: t.deletedAt });
    }
  }
  return map;
}

/** How far a show has been watched; used to keep the higher progress on merge. */
export function progressKey(show) {
  if (!show) return 0;
  const p = show.progress;
  if (p && p.season) return p.season * 10000 + (p.episode || 0);
  if (show.status === "finished") return 1e9;
  return 0;
}

export function mergeShow(a, b) {
  if (!a) return b;
  if (!b) return a;
  const at = timeOf(a.updatedAt);
  const bt = timeOf(b.updatedAt);
  const newer = at >= bt ? a : b;
  const older = at >= bt ? b : a;
  const out = { ...older, ...newer };
  if (progressKey(older) > progressKey(newer)) out.progress = older.progress;
  if (a.addedAt && b.addedAt) {
    out.addedAt = timeOf(a.addedAt) <= timeOf(b.addedAt) ? a.addedAt : b.addedAt;
  } else {
    out.addedAt = a.addedAt || b.addedAt;
  }
  out.updatedAt = at >= bt ? (a.updatedAt || b.updatedAt) : (b.updatedAt || a.updatedAt);
  return out;
}

export function loadState(raw) {
  if (!raw || typeof raw !== "object") return emptyState();
  const tombstones = [...normalizeTombstones(raw.tombstones).values()];
  const stoneAt = normalizeTombstones(tombstones);
  const shows = (Array.isArray(raw.shows) ? raw.shows : []).filter(s => {
    if (!s || s.id == null || !s.name) return false;
    const stone = stoneAt.get(asId(s.id));
    return !stone || timeOf(s.updatedAt) >= timeOf(stone.deletedAt);
  });
  return {
    version: 1,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    shows,
    tombstones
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
  const next = loadState({ ...state, updatedAt: state.updatedAt || new Date().toISOString() });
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
  const tombstones = (state.tombstones || []).filter(t => String(t.id) !== String(show.id));
  return { ...state, shows, tombstones, updatedAt: row.updatedAt };
}

export function removeShow(state, id) {
  const deletedAt = new Date().toISOString();
  const sid = asId(id);
  const shows = (state.shows || []).filter(s => String(s.id) !== sid);
  const stones = normalizeTombstones(state && state.tombstones);
  stones.set(sid, { id: sid, deletedAt });
  return { ...state, shows, tombstones: [...stones.values()], updatedAt: deletedAt };
}

/** Tombstone every show so a clear can sync without wiping a backup by accident. */
export function clearShows(state) {
  let next = state;
  for (const s of (state.shows || []).slice()) next = removeShow(next, s.id);
  return { ...next, updatedAt: new Date().toISOString() };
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

/**
 * Union two copies of the list by show id. A newer document never drops
 * items the other copy still has. Deletions apply only when a tombstone
 * is newer than that show's updatedAt.
 */
export function mergeStates(local, remote) {
  if (!remote || typeof remote !== "object") return loadState(local || emptyState());
  if (!local || typeof local !== "object") return loadState(remote);

  const a = loadState(local);
  const b = loadState(remote);

  const stones = normalizeTombstones([...(a.tombstones || []), ...(b.tombstones || [])]);
  const byId = new Map();
  for (const s of [...(a.shows || []), ...(b.shows || [])]) {
    if (!s || s.id == null || !s.name) continue;
    const id = asId(s.id);
    byId.set(id, mergeShow(byId.get(id), s));
  }

  const shows = [];
  for (const [id, show] of byId) {
    const stone = stones.get(id);
    if (stone && timeOf(stone.deletedAt) > timeOf(show.updatedAt)) continue;
    if (stone && timeOf(show.updatedAt) >= timeOf(stone.deletedAt)) stones.delete(id);
    shows.push(show);
  }

  const updatedAt = timeOf(a.updatedAt) >= timeOf(b.updatedAt)
    ? (a.updatedAt || b.updatedAt)
    : (b.updatedAt || a.updatedAt);

  return {
    version: 1,
    updatedAt: updatedAt || new Date().toISOString(),
    shows,
    tombstones: [...stones.values()]
  };
}

/**
 * Refuse to overwrite a non-empty remote backup with an empty local list.
 * An explicit clear (empty shows + tombstones) may be pushed. A blank
 * local list with no tombstones is never pushed when remote is unknown
 * or still has shows, so a failed load cannot wipe the backup.
 */
export function shouldPushState(local, remote) {
  const localShows = (local && local.shows) || [];
  const tombstones = (local && local.tombstones) || [];
  if (localShows.length > 0) return true;
  if (tombstones.length > 0) return true;
  if (remote == null) return false;
  return !((remote.shows) || []).length;
}

import { nextEpisode, watchedNext, evaluateProgress } from "./progress.js";
import { normalizeName } from "./csv.js";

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

export function mediaType(show) {
  if (!show) return "tv";
  if (show.isMovie === true || show.media === "movie") return "movie";
  const s = String(show.id || "");
  if (s.startsWith("movie:")) return "movie";
  return "tv";
}

export function tmdbNumericId(id) {
  const s = String(id == null ? "" : id);
  const m = s.match(/^(?:tv|movie):(\d+)$/);
  if (m) return m[1];
  if (/^\d+$/.test(s)) return s;
  return null;
}

export function isTmdbId(id) {
  return tmdbNumericId(id) != null;
}

export function titleKey(name) {
  return "title:" + normalizeName(name);
}

/** TMDB id + media type when known, otherwise a normalized title key with media. */
export function canonicalKey(show) {
  if (!show) return "";
  const media = mediaType(show);
  const num = tmdbNumericId(show.id) || tmdbNumericId(show.tmdbId);
  if (num) return "tmdb:" + media + ":" + num;
  return "title:" + media + ":" + normalizeName(show.name);
}

/** Same title and media when at least one side is not a TMDB id, or the same TMDB id of the same media. */
export function sameShow(a, b) {
  if (!a || !b) return false;
  if (mediaType(a) !== mediaType(b)) return false;
  const na = tmdbNumericId(a.id) || tmdbNumericId(a.tmdbId);
  const nb = tmdbNumericId(b.id) || tmdbNumericId(b.tmdbId);
  if (na && nb) return na === nb;
  return titleKey(a.name) === titleKey(b.name) && !!titleKey(a.name);
}

/** How far a show has been watched; used to keep the higher progress on merge. */
export function progressKey(show) {
  if (!show) return 0;
  const p = show.progress;
  if (p && p.season) return p.season * 10000 + (p.episode || 0);
  if (show.status === "finished") return 1e9;
  return 0;
}

function watchPos(p) {
  if (!p || !p.season) return 0;
  return p.season * 10000 + (p.episode || 0);
}

function unionWatched(a, b) {
  const list = [];
  const take = w => {
    if (!w) return;
    if (Array.isArray(w)) list.push(...w);
    else if (w.season) list.push(w);
  };
  take(a && a.watched);
  take(b && b.watched);
  take(a && a.progress);
  take(b && b.progress);
  const by = new Map();
  for (const w of list) {
    if (!w || !w.season) continue;
    const key = w.season + ":" + (w.episode || 0);
    by.set(key, { season: w.season, episode: w.episode || 0 });
  }
  const watched = [...by.values()].sort((x, y) => x.season - y.season || x.episode - y.episode);
  let progress = null;
  for (const w of watched) {
    if (watchPos(w) >= watchPos(progress)) progress = w;
  }
  if (!progress) {
    if (watchPos(a && a.progress) >= watchPos(b && b.progress)) progress = (a && a.progress) || (b && b.progress) || null;
    else progress = (b && b.progress) || null;
  }
  return { watched, progress };
}

function unionSeasonLists(a, b) {
  const map = new Map();
  for (const s of [...(a || []), ...(b || [])]) {
    if (!s || !(s.season_number > 0)) continue;
    const prev = map.get(s.season_number);
    if (!prev) {
      map.set(s.season_number, { ...s, episodes: (s.episodes || []).slice() });
      continue;
    }
    const byN = new Map();
    for (const e of [...(prev.episodes || []), ...(s.episodes || [])]) {
      if (e && e.episode_number) byN.set(e.episode_number, e);
    }
    map.set(s.season_number, {
      ...prev,
      ...s,
      episode_count: Math.max(prev.episode_count || 0, s.episode_count || 0, byN.size),
      episodes: [...byN.values()].sort((x, y) => x.episode_number - y.episode_number)
    });
  }
  return [...map.values()].sort((x, y) => x.season_number - y.season_number);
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

/** Collapse two records of the same show, preferring a TMDB id and the furthest progress. */
export function mergeDuplicateShows(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = mergeShow(a, b);
  if (isTmdbId(a.id)) out.id = a.id;
  if (isTmdbId(b.id)) out.id = b.id;
  if (isTmdbId(a.tmdbId) && !isTmdbId(out.id)) out.id = a.tmdbId;
  if (isTmdbId(b.tmdbId) && !isTmdbId(out.id)) out.id = b.tmdbId;
  const { watched, progress } = unionWatched(a, b);
  if (progress) out.progress = progress;
  if (watched.length) out.watched = watched;
  if ((a.seasons && a.seasons.length) || (b.seasons && b.seasons.length)) {
    out.seasons = unionSeasonLists(a.seasons, b.seasons);
  }
  out.poster = out.poster || a.poster || b.poster;
  out.poster_path = out.poster_path || a.poster_path || b.poster_path;
  out.tmdbStatus = out.tmdbStatus || a.tmdbStatus || b.tmdbStatus;
  if (out.ended == null) out.ended = a.ended != null ? a.ended : b.ended;
  out.overview = out.overview || a.overview || b.overview;
  if (a.isMovie || b.isMovie) out.isMovie = true;
  const ev = evaluateProgress(out, out.progress);
  if (out.isMovie) {
    if (a.status === "finished" || b.status === "finished" || ev.finished) out.status = "finished";
  } else if (ev.finished) {
    out.status = "finished";
  } else if (a.status === "finished" || b.status === "finished") {
    // Demote only when season / ended data shows the show is not actually done.
    // With no details, keep a user-marked Finished (e.g. a title with no seasons yet).
    const hasSeasonData = (out.seasons && out.seasons.length) || out.ended === true || out.ended === false || out.tmdbStatus;
    out.status = hasSeasonData ? "watching" : "finished";
  } else if (a.status === "watching" || b.status === "watching" || out.progress) {
    out.status = "watching";
  }
  return out;
}

function groupByCanonical(shows) {
  const tmdbByTitle = new Map();
  for (const s of shows) {
    if (!s || !s.name) continue;
    if (isTmdbId(s.id) || isTmdbId(s.tmdbId)) {
      tmdbByTitle.set(mediaType(s) + ":" + titleKey(s.name), canonicalKey(s));
    }
  }
  const groups = new Map();
  for (const s of shows) {
    if (!s || s.id == null || !s.name) continue;
    let key;
    if (isTmdbId(s.id) || isTmdbId(s.tmdbId)) key = canonicalKey(s);
    else key = tmdbByTitle.get(mediaType(s) + ":" + titleKey(s.name)) || canonicalKey(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return groups;
}

/**
 * One-time-safe (and idempotent) collapse of duplicate rows: same TMDB id, or
 * a title-keyed/csv stub next to a TMDB record of the same name. Dropped ids
 * get tombstones so a backup cannot bring them back.
 */
export function collapseDuplicates(state) {
  const stones = normalizeTombstones(state && state.tombstones);
  const incoming = ((state && state.shows) || []).filter(s => s && s.id != null && s.name);
  const living = incoming.filter(s => {
    const stone = stones.get(asId(s.id));
    return !stone || timeOf(s.updatedAt) >= timeOf(stone.deletedAt);
  });
  const groups = groupByCanonical(living);
  const shows = [];
  let changed = false;
  const now = new Date().toISOString();
  for (const members of groups.values()) {
    const kept = members.reduce(mergeDuplicateShows);
    const tmdb = members.find(s => isTmdbId(s.id)) || members.find(s => isTmdbId(s.tmdbId));
    if (tmdb && !isTmdbId(kept.id)) kept.id = isTmdbId(tmdb.id) ? tmdb.id : tmdb.tmdbId;
    shows.push(kept);
    for (const m of members) {
      if (String(m.id) !== String(kept.id)) {
        stones.set(asId(m.id), { id: asId(m.id), deletedAt: now });
        changed = true;
      }
    }
  }
  for (const s of shows) {
    const stone = stones.get(asId(s.id));
    if (stone && timeOf(s.updatedAt) >= timeOf(stone.deletedAt)) stones.delete(asId(s.id));
  }
  return {
    version: 1,
    updatedAt: changed ? now : ((state && state.updatedAt) || now),
    shows,
    tombstones: [...stones.values()]
  };
}

export function loadState(raw) {
  if (!raw || typeof raw !== "object") return emptyState();
  return collapseDuplicates({
    version: 1,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    shows: Array.isArray(raw.shows) ? raw.shows : [],
    tombstones: raw.tombstones
  });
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
  const row = { ...show, updatedAt: show.updatedAt && !show.id ? show.updatedAt : new Date().toISOString() };
  // Always stamp upserts as a new edit so re-adds beat old tombstones.
  row.updatedAt = new Date().toISOString();
  if (!row.addedAt) row.addedAt = row.updatedAt;
  const shows = (state.shows || []).slice();
  const matches = [];
  shows.forEach((s, i) => { if (sameShow(s, row)) matches.push(i); });
  const stones = normalizeTombstones(state && state.tombstones);
  if (!matches.length) {
    shows.push(row);
    stones.delete(asId(row.id));
    return { ...state, shows, tombstones: [...stones.values()], updatedAt: row.updatedAt };
  }
  let merged = shows[matches[0]];
  for (const i of matches) merged = mergeDuplicateShows(merged, shows[i]);
  merged = mergeDuplicateShows(merged, row);
  const dropped = [];
  const nextShows = [];
  const seen = new Set();
  for (let i = 0; i < shows.length; i++) {
    if (matches.includes(i)) continue;
    nextShows.push(shows[i]);
    seen.add(asId(shows[i].id));
  }
  nextShows.push(merged);
  for (const i of matches) {
    const prevId = asId(shows[i].id);
    if (prevId !== asId(merged.id)) {
      stones.set(prevId, { id: prevId, deletedAt: row.updatedAt });
      dropped.push(prevId);
    }
  }
  stones.delete(asId(merged.id));
  return { ...state, shows: nextShows, tombstones: [...stones.values()], updatedAt: row.updatedAt };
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
 * Union two copies of the list by canonical show key (TMDB id, else title).
 * A newer document never drops items the other copy still has. Deletions
 * apply only when a tombstone is newer than that show's updatedAt. Duplicate
 * rows for the same show are collapsed and the dropped ids are tombstoned.
 */
export function mergeStates(local, remote) {
  if (!remote || typeof remote !== "object") return loadState(local || emptyState());
  if (!local || typeof local !== "object") return loadState(remote);

  // Union the raw lists first, then collapse once. Collapsing each side
  // beforehand would tombstone a title-key id and drop the other side's
  // copy of that same show before progress can be merged.
  const a = local;
  const b = remote;
  const updatedAt = timeOf(a.updatedAt) >= timeOf(b.updatedAt)
    ? (a.updatedAt || b.updatedAt)
    : (b.updatedAt || a.updatedAt);

  return collapseDuplicates({
    version: 1,
    updatedAt: updatedAt || new Date().toISOString(),
    shows: [...(a.shows || []), ...(b.shows || [])],
    tombstones: [...(a.tombstones || []), ...(b.tombstones || [])]
  });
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


/* ---------- Backup copy (small) and backup code ---------- */

const SYNC_FIELDS = ["id", "tmdbId", "media", "isMovie", "name", "year", "poster", "posterColor", "genres", "genreIds",
  "runtime", "status", "progress", "watched", "service", "source", "estimated", "addedAt", "updatedAt", "ended",
  "tmdbStatus", "seasonCount", "episodeCount"];

/** What goes to the backup: the list, progress, and enough season counts to work out what's next.
 * Overviews, providers, and episode lists are fetched again from TMDB, so they stay off the backup. */
export function slimForSync(state) {
  const shows = ((state && state.shows) || []).map(s => {
    const o = {};
    for (const k of SYNC_FIELDS) if (s[k] !== undefined && s[k] !== null && s[k] !== "") o[k] = s[k];
    if (Array.isArray(s.seasons) && s.seasons.length) {
      o.seasons = s.seasons.filter(Boolean).map(z => ({
        season_number: z.season_number,
        episode_count: z.episode_count || (Array.isArray(z.episodes) ? z.episodes.length : 0)
      }));
    }
    return o;
  });
  return {
    version: 1,
    updatedAt: (state && state.updatedAt) || new Date().toISOString(),
    shows,
    tombstones: ((state && state.tombstones) || []).slice()
  };
}

/** A code that reconnects a new install to this device's backup: device id + backup key. */
export function makeBackupCode(device, key) {
  if (!DEVICE_RE.test(device || "") || !SYNC_KEY_RE.test(key || "")) return "";
  const hex = device + key;
  return "WN-" + hex.match(/.{1,8}/g).join("-").toUpperCase();
}

export function parseBackupCode(code) {
  const hex = String(code || "").replace(/^\s*WN/i, "").replace(/[^0-9a-f]/gi, "").toLowerCase();
  if (hex.length !== 96) return null;
  const device = hex.slice(0, 32);
  const key = hex.slice(32);
  if (!DEVICE_RE.test(device) || !SYNC_KEY_RE.test(key)) return null;
  return { device, key };
}

/** Point this browser at an existing backup (after a restore). */
export function adoptBackupIds(device, key, storage = globalThis.localStorage) {
  storage.setItem(DEVICE_KEY, device);
  storage.setItem(SYNC_KEY, key);
}

export const RESCUE_KEY = "whatsnext.v1.rescue";

/**
 * Parse Netflix Viewing activity CSV (Title, Date) and guess shows + latest episodes.
 * Official file: Account → Profiles → Viewing activity → Download all.
 */
import { evaluateProgress } from "./progress.js";

const EP_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, first: 1, second: 2, third: 3, fourth: 4, fifth: 5
};
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
const EP_NUM_RE = /^(?:Chapter|Episode|Ep)\s+([A-Za-z]+|\d+)\b[:.\s-]*(.*)$/i;

export function parseEpNum(token) {
  if (!token) return null;
  if (/^\d+$/.test(token)) return Number(token);
  const t = String(token).toLowerCase();
  if (EP_WORDS[t]) return EP_WORDS[t];
  if (ROMAN[t]) return ROMAN[t];
  return null;
}

export function parseCsv(text) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let i = 0, field = "", row = [], inQ = false;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { if (row.some(c => c.trim())) rows.push(row); row = []; };
  while (i < src.length) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ",") { pushField(); i++; continue; }
    if (c === "\n") { pushField(); pushRow(); i++; continue; }
    if (c === "\r") { i++; continue; }
    field += c; i++;
  }
  if (field.length || row.length) { pushField(); pushRow(); }
  return rows;
}

export function parseDate(s) {
  const t = String(s || "").trim();
  if (!t) return null;
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    const d = new Date(y, Number(m[1]) - 1, Number(m[2]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

function tvParts(raw, showName, season, rest) {
  const trimmed = String(rest || "").trim();
  const epn = trimmed.match(EP_NUM_RE);
  return {
    raw,
    showName: String(showName || "").trim(),
    season: season || null,
    episode: epn ? parseEpNum(epn[1]) : null,
    episodeName: epn ? (epn[2] || "").trim() || trimmed : trimmed,
    isMovie: false
  };
}

export function parseTitle(title) {
  const raw = String(title || "").trim();

  let m = raw.match(/^(.*?)(?::|\s+-\s+)\s*(?:Season|Series|Temporada|Staffel)\s+(\d+)\s*(?::\s*(.*))?$/i);
  if (m) return tvParts(raw, m[1], Number(m[2]), m[3] || "");

  m = raw.match(/^(.*?)(?::|\s+-\s+)\s*(?:Limited Series|Mini-?Series)\s*(?::\s*(.*))?$/i);
  if (m) return tvParts(raw, m[1], 1, m[2] || "");

  m = raw.match(/^(.*?)(?::|\s+-\s+)\s*(?:Part|Volume|Vol\.?|Book)\s+([A-Za-z]+|\d+)\s*(?::\s*(.*))?$/i);
  if (m) {
    const n = parseEpNum(m[2]);
    if (n) return tvParts(raw, m[1], n, m[3] || "");
  }

  // "Squid Game: Squid Game 2: Episode 3" / "Stranger Things: Stranger Things 4: Chapter One: …"
  m = raw.match(/^(.+?):\s*\1\s+(\d+)\s*(?::\s*(.*))?$/i);
  if (m) return tvParts(raw, m[1], Number(m[2]), m[3] || "");

  m = raw.match(/^(.*?)(?::|\s+-\s+)\s*((?:Chapter|Episode|Ep)\s+.+)$/i);
  if (m) return tvParts(raw, m[1], null, m[2]);

  if (raw.includes(":")) {
    const parts = raw.split(/\s*:\s*/);
    return {
      raw,
      showName: parts[0].trim(),
      season: null,
      episode: null,
      episodeName: parts.slice(1).join(": ").trim(),
      isMovie: false
    };
  }

  return { raw, showName: raw, season: null, episode: null, episodeName: "", isMovie: true };
}

export function parseNetflixCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { header: [], rows: [] };
  const header = rows[0].map(h => h.trim().toLowerCase());
  const titleIdx = header.findIndex(h => h === "title");
  const dateIdx = header.findIndex(h => h === "date");
  if (titleIdx < 0) {
    return {
      header: ["title", "date"],
      rows: rows.map(r => rowFrom(r[0], r[1])).filter(Boolean)
    };
  }
  return {
    header,
    rows: rows.slice(1).map(r => rowFrom(r[titleIdx], r[dateIdx])).filter(Boolean)
  };
}

function rowFrom(title, date) {
  const parsed = parseTitle(title);
  if (!parsed.showName) return null;
  return { ...parsed, date: parseDate(date), dateText: String(date || "").trim() };
}

export function normalizeName(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return dp[m];
}

export function scoreEpisodeName(a, b) {
  const na = normalizeName(a), nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  if (na.includes(nb) || nb.includes(na)) return 90;
  const ta = na.split(" ").filter(w => w.length > 1);
  const tb = nb.split(" ").filter(w => w.length > 1);
  const setB = new Set(tb);
  const inter = ta.filter(t => setB.has(t)).length;
  const union = new Set([...ta, ...tb]).size;
  const jacc = union ? inter / union : 0;
  if (jacc >= 0.8) return 85;
  if (jacc >= 0.6) return 72;
  const ratio = 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);
  if (ratio >= 0.85) return 80;
  if (ratio >= 0.7) return 65;
  return Math.round(ratio * 50);
}

function itemIsMovie(s) {
  return !!(s && (s.isMovie === true || s.media === "movie" || String(s.id || "").startsWith("movie:")));
}

export function matchShow(name, catalog, opts = {}) {
  const q = normalizeName(name);
  if (!q || !catalog) return null;
  const pool = catalog.filter(s => {
    if (!opts.media) return true;
    return opts.media === "movie" ? itemIsMovie(s) : !itemIsMovie(s);
  });
  const exact = pool.find(s => normalizeName(s.name) === q);
  if (exact) return { show: exact, score: 100 };
  const starts = pool.find(s => normalizeName(s.name).startsWith(q) || q.startsWith(normalizeName(s.name)));
  if (starts) return { show: starts, score: 80 };
  const part = pool.find(s => normalizeName(s.name).includes(q) || q.includes(normalizeName(s.name)));
  if (part) return { show: part, score: 60 };
  return null;
}

export function findEpisodeNumber(show, season, episodeName) {
  if (!episodeName || !show) return null;
  const seasons = season
    ? (show.seasons || []).filter(x => x.season_number === season)
    : (show.seasons || []).filter(x => (x.season_number || 0) > 0);
  let best = null;
  for (const s of seasons) {
    for (const e of (s.episodes || [])) {
      const score = scoreEpisodeName(episodeName, e.name || "");
      // Also try "Chapter N: Name" vs Name
      const alt = scoreEpisodeName(episodeName, `Chapter ${e.episode_number}: ${e.name || ""}`);
      const sc = Math.max(score, alt);
      if (sc >= 80 && (!best || sc > best.score)) {
        best = { season: s.season_number, episode: e.episode_number, score: sc };
      }
    }
  }
  return best;
}

/**
 * Fold viewing rows into one guess per show: latest date, highest season/episode.
 * When the episode title cannot be matched confidently, estimate the episode as
 * the count of distinct titles watched in the latest season and flag it.
 */
export function guessFromRows(rows, catalog = []) {
  const groups = new Map();
  for (const row of rows) {
    const key = normalizeName(row.showName);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { showName: row.showName, rows: [] });
    groups.get(key).rows.push(row);
  }
  const guesses = [];
  for (const g of groups.values()) {
    const tvHit = matchShow(g.showName, catalog, { media: "tv" });
    const movieHit = matchShow(g.showName, catalog, { media: "movie" });
    const tvCatalog = tvHit && tvHit.show;
    const enriched = g.rows.map(r => {
      let episode = r.episode;
      let estimated = false;
      let matchScore = episode ? 100 : 0;
      if (!episode && r.episodeName && tvCatalog) {
        const hit = findEpisodeNumber(tvCatalog, r.season, r.episodeName);
        if (hit) {
          episode = hit.episode;
          if (!r.season) r = { ...r, season: hit.season };
          matchScore = hit.score;
        }
      }
      return { ...r, episode, estimated, matchScore };
    });
    enriched.sort((a, b) => {
      const da = a.date ? a.date.getTime() : 0;
      const db = b.date ? b.date.getTime() : 0;
      if (db !== da) return db - da;
      const sa = a.season || 0, sb = b.season || 0;
      if (sb !== sa) return sb - sa;
      return (b.episode || 0) - (a.episode || 0);
    });
    const latest = enriched[0];
    let season = latest.season;
    let episode = latest.episode;
    let estimated = false;
    if (season && !episode) {
      const same = enriched.filter(r => r.season === season && r.episode);
      if (same.length) episode = Math.max(...same.map(r => r.episode));
    }
    if (season && !episode) {
      const distinct = new Set(
        enriched
          .filter(r => r.season === season)
          .map(r => normalizeName(r.episodeName || r.raw))
          .filter(Boolean)
      );
      if (distinct.size) {
        episode = distinct.size;
        estimated = true;
      }
    }
    if (!season && !latest.isMovie) {
      const seasonsSeen = enriched.map(r => r.season).filter(Boolean);
      season = seasonsSeen.length ? Math.max(...seasonsSeen) : null;
    }
    const looksMovie = !!(latest.isMovie && !season);
    let isMovie = false;
    let ambiguous = false;
    let catalogShow = null;
    let matchScore = 0;
    const tvConf = tvHit && tvHit.score >= 100;
    const movieConf = movieHit && movieHit.score >= 100;
    const tvGood = tvHit && tvHit.score >= 80;
    const movieGood = movieHit && movieHit.score >= 80;
    if (!looksMovie) {
      isMovie = false;
      catalogShow = tvHit ? tvHit.show : null;
      matchScore = tvHit ? tvHit.score : 0;
    } else if (movieConf && !tvConf) {
      isMovie = true;
      catalogShow = movieHit.show;
      matchScore = movieHit.score;
    } else if (tvConf && !movieConf) {
      isMovie = false;
      catalogShow = tvHit.show;
      matchScore = tvHit.score;
    } else if (movieGood && tvGood) {
      ambiguous = true;
      isMovie = true;
      catalogShow = movieHit.show;
      matchScore = movieHit.score;
    } else if (movieConf || movieGood) {
      isMovie = true;
      catalogShow = movieHit.show;
      matchScore = movieHit.score;
    } else if (tvGood) {
      isMovie = false;
      catalogShow = tvHit.show;
      matchScore = tvHit.score;
    } else {
      // No confident TMDB match. Keep it on the review screen with a TV/Movie choice.
      ambiguous = true;
      isMovie = true;
      catalogShow = movieHit ? movieHit.show : null;
      matchScore = movieHit ? movieHit.score : 0;
    }
    if (isMovie) { season = null; episode = null; }
    const progress = !isMovie && season && episode ? { season, episode } : null;
    const ev = isMovie
      ? { status: "finished", caughtUp: false, finished: true }
      : evaluateProgress(catalogShow || { seasons: [], ended: false }, progress);
    guesses.push({
      showName: catalogShow ? catalogShow.name : g.showName,
      rawName: g.showName,
      match: catalogShow,
      tvMatch: tvHit ? tvHit.show : null,
      movieMatch: movieHit ? movieHit.show : null,
      matchScore,
      season: isMovie ? null : (season || null),
      episode: isMovie ? null : (episode || null),
      episodeName: latest.episodeName || "",
      date: latest.date,
      dateText: latest.dateText,
      plays: enriched.length,
      status: ev.status,
      caughtUp: !!ev.caughtUp,
      estimated: isMovie ? false : estimated,
      included: true,
      isMovie,
      ambiguous
    });
  }
  guesses.sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  return guesses;
}

/** List status to save from the import review screen. Movies default to Watched. */
export function statusForImport(g, show) {
  if (g && (g.isMovie === true || g.media === "movie")) {
    return g.status === "want" ? "want" : "finished";
  }
  const progress = g && g.season && g.episode ? { season: g.season, episode: g.episode } : null;
  const ev = evaluateProgress((show || (g && g.match) || { seasons: [], ended: false }), progress);
  return g && g.status === "finished" ? "finished" : ev.status;
}


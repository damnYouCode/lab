/**
 * Parse Netflix Viewing activity CSV (Title, Date) and guess shows + latest episodes.
 * Official file: Account → Profiles → Viewing activity → Download all.
 */

const SEASON_RE = /^(.*?)(?::|\s+-\s+)\s*(?:Season|Series|Temporada|Staffel)\s+(\d+)\s*(?::\s*(.*))?$/i;
const LIMITED_RE = /^(.*?)(?::|\s+-\s+)\s*(?:Limited Series|Miniseries|Mini-Series)\s*(?::\s*(.*))?$/i;
const EP_WORDS = {one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20};
const EP_NUM_RE = /^(?:Chapter|Episode|Ep)\s+([A-Za-z]+|\d+)\b[:.\s-]*(.*)$/i;
function parseEpNum(token) {
  if (!token) return null;
  if (/^\d+$/.test(token)) return Number(token);
  const n = EP_WORDS[String(token).toLowerCase()];
  return n || null;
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
  // M/D/YY, M/D/YYYY, YYYY-MM-DD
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

export function parseTitle(title) {
  const raw = String(title || "").trim();
  let m = raw.match(SEASON_RE);
  if (m) {
    const rest = (m[3] || "").trim();
    const epn = rest.match(EP_NUM_RE);
    return {
      raw,
      showName: m[1].trim(),
      season: Number(m[2]),
      episode: epn ? parseEpNum(epn[1]) : null,
      episodeName: epn ? (epn[2] || "").trim() || rest : rest,
      isMovie: false
    };
  }
  m = raw.match(LIMITED_RE);
  if (m) {
    return {
      raw,
      showName: m[1].trim(),
      season: 1,
      episode: null,
      episodeName: (m[2] || "").trim(),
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
    // maybe no header — treat first row as data if it looks like Title,Date
    const body = rows;
    return {
      header: ["title", "date"],
      rows: body.map(r => rowFrom(r[0], r[1])).filter(Boolean)
    };
  }
  const body = rows.slice(1);
  return {
    header,
    rows: body.map(r => rowFrom(r[titleIdx], r[dateIdx])).filter(Boolean)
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

export function matchShow(name, catalog) {
  const q = normalizeName(name);
  if (!q || !catalog) return null;
  const exact = catalog.find(s => normalizeName(s.name) === q);
  if (exact) return { show: exact, score: 100 };
  const starts = catalog.find(s => normalizeName(s.name).startsWith(q) || q.startsWith(normalizeName(s.name)));
  if (starts) return { show: starts, score: 80 };
  const part = catalog.find(s => normalizeName(s.name).includes(q) || q.includes(normalizeName(s.name)));
  if (part) return { show: part, score: 60 };
  return null;
}

function findEpisodeNumber(show, season, episodeName) {
  if (!episodeName || !show) return null;
  const s = (show.seasons || []).find(x => x.season_number === season);
  if (!s || !s.episodes) return null;
  const q = normalizeName(episodeName);
  const hit = s.episodes.find(e => {
    const n = normalizeName(e.name);
    return n === q || n.includes(q) || q.includes(n);
  });
  return hit ? hit.episode_number : null;
}

/**
 * Fold viewing rows into one guess per show: latest date, highest season/episode.
 * `catalog` is an array of show objects (mock or TMDB-shaped).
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
    const matched = matchShow(g.showName, catalog);
    const catalogShow = matched ? matched.show : null;
    const enriched = g.rows.map(r => {
      let episode = r.episode;
      if (!episode && r.episodeName && catalogShow && r.season) {
        episode = findEpisodeNumber(catalogShow, r.season, r.episodeName);
      }
      return { ...r, episode };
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
    // If the most recent row has a season but no episode number, take the max episode that day in that season
    if (season && !episode) {
      const same = enriched.filter(r => r.season === season && r.episode);
      if (same.length) episode = Math.max(...same.map(r => r.episode));
    }
    // For movies, treat as a single "episode" finished
    const isMovie = latest.isMovie && !season;
    if (isMovie) { season = 1; episode = 1; }
    const lastSeason = catalogShow ? Math.max(0, ...((catalogShow.seasons || []).filter(s => s.season_number > 0).map(s => s.season_number))) : season;
    const lastCount = catalogShow && lastSeason
      ? ((catalogShow.seasons || []).find(s => s.season_number === lastSeason) || {}).episode_count
      : null;
    const finished = isMovie || (lastSeason && lastCount && season === lastSeason && episode === lastCount);
    guesses.push({
      showName: catalogShow ? catalogShow.name : g.showName,
      rawName: g.showName,
      match: catalogShow,
      matchScore: matched ? matched.score : 0,
      season: season || null,
      episode: episode || null,
      episodeName: latest.episodeName || "",
      date: latest.date,
      dateText: latest.dateText,
      plays: enriched.length,
      status: finished ? "finished" : "watching",
      included: true,
      isMovie
    });
  }
  guesses.sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  return guesses;
}

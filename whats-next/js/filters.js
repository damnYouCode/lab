import { normalizeName } from "./csv.js";
import { mediaType } from "./store.js";

/** Official TMDB TV genre list (fallback when the proxy cannot fetch /genre/tv/list). */
export const TMDB_TV_GENRES = [
  { id: 10759, name: "Action & Adventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 18, name: "Drama" },
  { id: 10751, name: "Family" },
  { id: 10762, name: "Kids" },
  { id: 9648, name: "Mystery" },
  { id: 10763, name: "News" },
  { id: 10764, name: "Reality" },
  { id: 10765, name: "Sci-Fi & Fantasy" },
  { id: 10766, name: "Soap" },
  { id: 10767, name: "Talk" },
  { id: 10768, name: "War & Politics" },
  { id: 37, name: "Western" }
];

/** Official TMDB movie genre list (fallback when the proxy cannot fetch /genre/movie/list). */
export const TMDB_MOVIE_GENRES = [
  { id: 28, name: "Action" },
  { id: 12, name: "Adventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 18, name: "Drama" },
  { id: 10751, name: "Family" },
  { id: 14, name: "Fantasy" },
  { id: 36, name: "History" },
  { id: 27, name: "Horror" },
  { id: 10402, name: "Music" },
  { id: 9648, name: "Mystery" },
  { id: 10749, name: "Romance" },
  { id: 878, name: "Science Fiction" },
  { id: 10770, name: "TV Movie" },
  { id: 53, name: "Thriller" },
  { id: 10752, name: "War" },
  { id: 37, name: "Western" }
];

const NAME_ALIASES = {
  "sci fi": "Sci-Fi & Fantasy",
  "sci-fi": "Sci-Fi & Fantasy",
  "science fiction": "Science Fiction",
  "action and adventure": "Action & Adventure",
  "war and politics": "War & Politics",
  "tv movie": "TV Movie"
};

export function mergeGenreLists(tvList = TMDB_TV_GENRES, movieList = TMDB_MOVIE_GENRES) {
  const byId = new Map();
  const byName = new Map();
  for (const g of [...tvList, ...movieList]) {
    if (!g || g.id == null || !g.name) continue;
    const id = Number(g.id);
    const name = String(g.name).trim();
    byId.set(id, name);
    const key = normalizeName(name);
    const prev = byName.get(key);
    if (!prev) byName.set(key, { name, ids: [id] });
    else if (!prev.ids.includes(id)) prev.ids.push(id);
  }
  return { byId, byName, all: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

export const MERGED_GENRES = mergeGenreLists();

export function resolveGenreName(id, lists = MERGED_GENRES) {
  const n = lists.byId.get(Number(id));
  return n || "";
}

export function resolveGenreFromName(name, lists = MERGED_GENRES) {
  const q = normalizeName(name);
  if (!q) return null;
  if (lists.byName.has(q)) return lists.byName.get(q);
  const alias = NAME_ALIASES[q];
  if (alias && lists.byName.has(normalizeName(alias))) return lists.byName.get(normalizeName(alias));
  return null;
}

/** Display names for a saved title, from ids and/or stored name strings. */
export function genreNamesOf(show, lists = MERGED_GENRES) {
  const names = [];
  const seen = new Set();
  const add = name => {
    const n = String(name || "").trim();
    if (!n) return;
    const key = normalizeName(n);
    if (seen.has(key)) return;
    seen.add(key);
    names.push(n);
  };
  for (const id of show && show.genreIds || []) {
    add(resolveGenreName(id, lists) || null);
  }
  for (const n of show && show.genres || []) {
    const hit = resolveGenreFromName(n, lists);
    add(hit ? hit.name : n);
  }
  return names;
}

/** Unique genres present on the given items, for chip labels. */
export function genresInList(shows, lists = MERGED_GENRES) {
  const map = new Map();
  for (const s of shows || []) {
    for (const name of genreNamesOf(s, lists)) {
      const key = normalizeName(name);
      if (!map.has(key)) map.set(key, name);
    }
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

export function listHasMovies(shows) {
  return (shows || []).some(s => mediaType(s) === "movie");
}

export function matchesTitle(show, query) {
  const q = normalizeName(query);
  if (!q) return true;
  return normalizeName(show && show.name).includes(q);
}

export function matchesType(show, type) {
  const t = type || "all";
  if (t === "all" || !t) return true;
  if (t === "movie") return mediaType(show) === "movie";
  return mediaType(show) !== "movie";
}

export function matchesGenres(show, selectedNames, lists = MERGED_GENRES) {
  const wanted = (selectedNames || []).map(normalizeName).filter(Boolean);
  if (!wanted.length) return true;
  const have = genreNamesOf(show, lists).map(normalizeName);
  return wanted.some(w => have.includes(w));
}

export function filterShows(shows, { query = "", genres = [], type = "all" } = {}, lists = MERGED_GENRES) {
  return (shows || []).filter(s =>
    matchesType(s, type) && matchesTitle(s, query) && matchesGenres(s, genres, lists)
  );
}

export function formatRuntime(minutes) {
  const n = Number(minutes);
  if (!n || n < 1) return "";
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h && m) return h + " hr " + m + " min";
  if (h) return h === 1 ? "1 hr" : h + " hr";
  return m + " min";
}

/** Genres on these titles with how many titles have each, sorted by name. */
export function genreCounts(shows, lists = MERGED_GENRES) {
  const counts = new Map();
  for (const s of shows || []) {
    for (const name of new Set(genreNamesOf(s, lists))) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/** TMDB genre ids (TV and movie lists) for one merged genre name. */
export function genreIdsForName(name, lists = MERGED_GENRES) {
  const hit = resolveGenreFromName(name, lists);
  return hit ? hit.ids.slice() : [];
}

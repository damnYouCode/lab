import { MOCK_SHOWS, MOCK_BY_ID, mockSearch } from "./mock-data.js";
import { normalizeProviders } from "./providers.js";
import { normalizeName } from "./csv.js";
import { mediaType, tmdbNumericId } from "./store.js";
import { mergeGenreLists, TMDB_TV_GENRES, TMDB_MOVIE_GENRES } from "./filters.js";

export function tmdbImageUrl(path, size = "w185") {
  const p = String(path || "").trim();
  if (!p) return "";
  if (/^https?:\/\//i.test(p)) return p;
  const rel = p.startsWith("/") ? p : "/" + p;
  return "https://image.tmdb.org/t/p/" + size + rel;
}

function endedFromTmdb(info) {
  const s = String((info && info.status) || "");
  return /^(ended|canceled|cancelled|released)$/i.test(s);
}

function clone(obj) {
  return obj == null ? obj : JSON.parse(JSON.stringify(obj));
}

function hasSeasonEpisodes(show, n) {
  const s = (show && show.seasons || []).find(x => x.season_number === n);
  return !!(s && Array.isArray(s.episodes) && s.episodes.length);
}

function movieId(tmdbId) {
  const n = tmdbNumericId(tmdbId) || String(tmdbId);
  return "movie:" + n;
}

/**
 * Run `fn` over `items` with at most `limit` jobs in flight.
 * `onProgress(done, total, value, index)` fires after each item settles.
 */
export async function mapPool(items, limit, fn, onProgress) {
  const list = Array.from(items || []);
  const out = new Array(list.length);
  let next = 0;
  let done = 0;
  const workers = Math.max(0, Math.min(Math.max(1, limit || 1), list.length));
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= list.length) return;
      try {
        out[i] = await fn(list[i], i);
      } catch (err) {
        out[i] = undefined;
      }
      done++;
      if (onProgress) onProgress(done, list.length, out[i], i);
    }
  }
  if (!list.length) return out;
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

/**
 * Catalog access. Live TMDB calls go through a same-origin or relay proxy so the
 * API key never sits in the page. Mock mode uses the built-in sample shows.
 *
 * Lookups are cached per title / show id for the session. Details use
 * append_to_response so providers and needed seasons arrive in one request.
 * Episode lists are only fetched for seasons the caller asks for — not every
 * season of the show.
 */
export function createCatalog({ mock, apiBase }) {
  const base = String(apiBase || "").replace(/\/+$/, "");
  const searchCache = new Map();
  const titleCache = new Map();
  const detailsCache = new Map();
  let genreCache = null;

  async function tmdb(path, params = {}) {
    const usp = new URLSearchParams(params);
    const url = `${base}/whatsnext/tmdb?path=${encodeURIComponent(path)}${usp.toString() ? "&" + usp.toString() : ""}`;
    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (res.ok) return res.json();
      if (res.status !== 429 && res.status < 500) break;
      await new Promise(ok => setTimeout(ok, 700 * (attempt + 1) * (attempt + 1)));
    }
    throw new Error("Show lookup failed");
  }

  function genreFields(r) {
    const fromObjs = (r.genres || []).filter(g => g && (g.id != null || g.name));
    const ids = (r.genre_ids || fromObjs.map(g => g.id)).map(Number).filter(n => n);
    const names = fromObjs.map(g => g.name).filter(Boolean);
    if (!names.length && r.genre_names) names.push(...r.genre_names.filter(Boolean));
    return { genreIds: ids, genres: names };
  }

  function fromTmdbTv(r) {
    const g = genreFields(r);
    return {
      media: "tv",
      isMovie: false,
      id: r.id,
      tmdbId: r.id,
      name: r.name,
      year: (r.first_air_date || "").slice(0, 4) || "",
      overview: r.overview || "",
      poster: r.poster_path || r.poster || null,
      posterColor: "#2a2a3d",
      genreIds: g.genreIds,
      genres: g.genres,
      popularity: r.popularity || 0,
      providers: normalizeProviders(r.providers || []),
      seasons: r.seasons || [],
      seasonCount: r.number_of_seasons || (r.seasons || []).filter(s => s.season_number > 0).length,
      episodeCount: r.number_of_episodes || 0,
      tmdbStatus: r.status || "",
      inProduction: !!r.in_production,
      ended: endedFromTmdb(r)
    };
  }

  function fromTmdbMovie(r) {
    const g = genreFields(r);
    const tid = r.id;
    return {
      media: "movie",
      isMovie: true,
      id: movieId(tid),
      tmdbId: tid,
      name: r.title || r.name,
      year: (r.release_date || "").slice(0, 4) || "",
      runtime: r.runtime || 0,
      overview: r.overview || "",
      poster: r.poster_path || r.poster || null,
      posterColor: "#2a2a3d",
      genreIds: g.genreIds,
      genres: g.genres,
      popularity: r.popularity || 0,
      providers: normalizeProviders(r.providers || []),
      seasons: [],
      seasonCount: 0,
      episodeCount: 0,
      tmdbStatus: r.status || "Released",
      ended: true
    };
  }

  function flattenProviders(payload) {
    const us = payload && payload.results && payload.results.US;
    if (!us) return [];
    return [...(us.flatrate || []), ...(us.ads || [])];
  }

  function mergeDetails(prev, next) {
    if (!prev) return next;
    const seasons = (next.seasons || []).map(s => {
      const old = (prev.seasons || []).find(x => x.season_number === s.season_number);
      if (old && (!s.episodes || !s.episodes.length) && old.episodes && old.episodes.length) {
        return { ...s, episodes: old.episodes, episode_count: s.episode_count || old.episode_count };
      }
      return s;
    });
    return {
      ...prev,
      ...next,
      seasons,
      providers: (next.providers && next.providers.length) ? next.providers : prev.providers,
      poster: next.poster || prev.poster,
      genreIds: (next.genreIds && next.genreIds.length) ? next.genreIds : prev.genreIds,
      genres: (next.genres && next.genres.length) ? next.genres : prev.genres,
      runtime: next.runtime || prev.runtime
    };
  }

  function detailsSatisfied(cached, wantSeasons, media) {
    if (!cached) return false;
    if (media === "movie") return !!(cached.genreIds || cached.genres);
    if (!(cached.seasons && cached.seasons.length)) return false;
    return wantSeasons.every(n => hasSeasonEpisodes(cached, n));
  }

  function pickHit(hits, q) {
    if (!hits || !hits.length) return null;
    const key = normalizeName(q);
    const exact = hits.find(s => normalizeName(s.name) === key);
    const starts = hits.find(s => normalizeName(s.name).startsWith(key) || key.startsWith(normalizeName(s.name)));
    return exact || starts || hits[0];
  }

  function scoreHit(hit, q) {
    if (!hit) return 0;
    const key = normalizeName(q);
    const n = normalizeName(hit.name);
    if (n === key) return 100;
    if (n.startsWith(key) || key.startsWith(n)) return 80;
    if (n.includes(key) || key.includes(n)) return 60;
    return 0;
  }

  async function searchMedia(query, media, skipProviders) {
    const path = media === "movie" ? "/search/movie" : "/search/tv";
    const data = await tmdb(path, { query, language: "en-US" });
    const results = (data.results || []).slice(0, 12).map(r => media === "movie" ? fromTmdbMovie(r) : fromTmdbTv(r));
    if (!skipProviders) {
      await Promise.all(results.slice(0, 6).map(async s => {
        try {
          const wp = await tmdb(`/${media === "movie" ? "movie" : "tv"}/${s.tmdbId || tmdbNumericId(s.id)}/watch/providers`);
          s.providers = normalizeProviders(flattenProviders(wp));
        } catch { /* leave empty badges */ }
      }));
    }
    return results;
  }

  return {
    mock: !!mock,
    async genreList() {
      if (genreCache) return genreCache;
      if (mock) {
        genreCache = mergeGenreLists();
        return genreCache;
      }
      try {
        const [tv, movie] = await Promise.all([
          tmdb("/genre/tv/list", { language: "en-US" }),
          tmdb("/genre/movie/list", { language: "en-US" })
        ]);
        genreCache = mergeGenreLists(tv.genres || TMDB_TV_GENRES, movie.genres || TMDB_MOVIE_GENRES);
      } catch {
        genreCache = mergeGenreLists();
      }
      return genreCache;
    },
    async search(query, opts = {}) {
      const q = String(query || "").trim();
      if (!q) return [];
      const media = opts.media || "all";
      if (mock) {
        const hits = mockSearch(q);
        if (media === "movie") return hits.filter(s => mediaType(s) === "movie");
        if (media === "tv") return hits.filter(s => mediaType(s) !== "movie");
        return hits;
      }
      const cacheKey = media + ":" + normalizeName(q) + (opts.skipProviders ? ":bare" : "");
      if (searchCache.has(cacheKey)) return clone(searchCache.get(cacheKey));
      let results;
      if (media === "tv" || media === "movie") {
        results = await searchMedia(q, media, !!opts.skipProviders);
      } else {
        const [tv, movies] = await Promise.all([
          searchMedia(q, "tv", !!opts.skipProviders),
          searchMedia(q, "movie", !!opts.skipProviders)
        ]);
        results = [...tv, ...movies].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
      }
      searchCache.set(cacheKey, clone(results));
      return results;
    },
    async lookupTitle(name, opts = {}) {
      const q = String(name || "").trim();
      if (!q) return null;
      const media = opts.media || "tv";
      const key = media + ":" + normalizeName(q);
      if (titleCache.has(key)) return clone(titleCache.get(key));
      if (mock) {
        const hits = mockSearch(q).filter(s => media === "movie" ? mediaType(s) === "movie" : mediaType(s) !== "movie");
        const exact = hits.find(s => normalizeName(s.name) === normalizeName(q));
        const hit = exact || hits[0] || null;
        titleCache.set(key, hit);
        return clone(hit);
      }
      const hits = await this.search(q, { media, skipProviders: true });
      const hit = pickHit(hits, q);
      titleCache.set(key, hit || null);
      return clone(hit);
    },
    async lookupBoth(name) {
      const q = String(name || "").trim();
      if (!q) return { tv: null, movie: null, tvScore: 0, movieScore: 0 };
      const [tv, movie] = await Promise.all([
        this.lookupTitle(q, { media: "tv" }),
        this.lookupTitle(q, { media: "movie" })
      ]);
      return {
        tv,
        movie,
        tvScore: scoreHit(tv, q),
        movieScore: scoreHit(movie, q)
      };
    },
    async details(id, opts = {}) {
      const media = opts.media || (String(id).startsWith("movie:") || opts.isMovie ? "movie" : "tv");
      if (mock) {
        const s = MOCK_BY_ID[id] || MOCK_BY_ID[Number(id)] || MOCK_BY_ID["movie:" + tmdbNumericId(id)];
        if (!s) throw new Error("Show not found");
        return s;
      }
      const num = tmdbNumericId(id);
      if (!num) throw new Error("Show not found");
      if (media === "movie") {
        const cacheKey = "movie:" + num;
        const cached = detailsCache.get(cacheKey);
        if (detailsSatisfied(cached, [], "movie")) return clone(cached);
        const info = await tmdb(`/movie/${encodeURIComponent(num)}`, {
          language: "en-US",
          append_to_response: "watch/providers"
        });
        const show = fromTmdbMovie(info);
        const wp = info["watch/providers"] || info.watch_providers || null;
        show.providers = normalizeProviders(flattenProviders(wp));
        const merged = mergeDetails(cached, show);
        detailsCache.set(cacheKey, clone(merged));
        return clone(merged);
      }

      const sid = String(num);
      const wantSeasons = opts.light
        ? []
        : [...new Set((Array.isArray(opts.seasons) ? opts.seasons : []).map(Number).filter(n => n > 0))];
      const cached = detailsCache.get("tv:" + sid);
      if (detailsSatisfied(cached, wantSeasons, "tv")) return clone(cached);

      const append = ["watch/providers", ...wantSeasons.map(n => "season/" + n)];
      const info = await tmdb(`/tv/${encodeURIComponent(sid)}`, {
        language: "en-US",
        append_to_response: append.join(",")
      });
      const show = fromTmdbTv(info);
      const wp = info["watch/providers"] || info.watch_providers || null;
      show.providers = normalizeProviders(flattenProviders(wp));
      show.seasons = (info.seasons || [])
        .filter(s => (s.season_number || 0) > 0)
        .map(s => ({
          season_number: s.season_number,
          episode_count: s.episode_count,
          name: s.name,
          episodes: []
        }));
      show.seasonCount = info.number_of_seasons || show.seasons.length;
      show.episodeCount = info.number_of_episodes || 0;
      show.tmdbStatus = info.status || show.tmdbStatus || "";
      show.inProduction = !!info.in_production;
      show.ended = endedFromTmdb(info);
      show.poster = info.poster_path || show.poster;
      for (const n of wantSeasons) {
        const season = info["season/" + n] || info["season_" + n];
        const slot = show.seasons.find(s => s.season_number === n);
        if (slot && season) {
          slot.episodes = (season.episodes || []).map(e => ({
            episode_number: e.episode_number,
            name: e.name || "",
            air_date: e.air_date || ""
          }));
          if (!slot.episode_count && slot.episodes.length) slot.episode_count = slot.episodes.length;
        }
      }
      const merged = mergeDetails(cached, show);
      detailsCache.set("tv:" + sid, clone(merged));
      return clone(merged);
    },
    /** Popular shows and movies on one service. Optional genre ids (TMDB, either list) narrow it. */
    async recommendations(showIds, serviceId, opts = {}) {
      if (mock) return MOCK_SHOWS.slice();
      const { SERVICES } = await import("./providers.js");
      const svc = SERVICES.find(s => s.id === serviceId);
      if (!svc) return [];
      const params = {
        watch_region: "US",
        with_watch_providers: String(svc.tmdb),
        with_watch_monetization_types: "flatrate",
        sort_by: "popularity.desc",
        language: "en-US"
      };
      if (opts.genreIds && opts.genreIds.length) params.with_genres = opts.genreIds.join("|");
      const pages = opts.pages || 1;
      const want = opts.type || "all";
      const jobs = [];
      for (let page = 1; page <= pages; page++) {
        if (want !== "movie") jobs.push(tmdb("/discover/tv", { ...params, page: String(page) }).then(d => (d.results || []).map(fromTmdbTv)).catch(() => []));
        if (want !== "tv") jobs.push(tmdb("/discover/movie", { ...params, page: String(page) }).then(d => (d.results || []).map(fromTmdbMovie)).catch(() => []));
      }
      const badge = normalizeProviders([{ provider_id: svc.tmdb, provider_name: svc.name }]);
      const seen = new Set();
      const out = [];
      for (const list of await Promise.all(jobs)) {
        for (const s of list) {
          if (seen.has(String(s.id))) continue;
          seen.add(String(s.id));
          s.providers = badge;
          if (!s.genres.length && s.genreIds.length && opts.lists) s.genres = s.genreIds.map(id => opts.lists.byId.get(id)).filter(Boolean);
          out.push(s);
        }
      }
      return out;
    },
    allMock() {
      return MOCK_SHOWS.slice();
    }
  };
}

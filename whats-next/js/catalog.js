import { MOCK_SHOWS, MOCK_BY_ID, mockSearch } from "./mock-data.js";
import { normalizeProviders } from "./providers.js";
import { normalizeName } from "./csv.js";

export function tmdbImageUrl(path, size = "w185") {
  const p = String(path || "").trim();
  if (!p) return "";
  if (/^https?:\/\//i.test(p)) return p;
  const rel = p.startsWith("/") ? p : "/" + p;
  return "https://image.tmdb.org/t/p/" + size + rel;
}

function endedFromTmdb(info) {
  const s = String((info && info.status) || "");
  return /^(ended|canceled|cancelled)$/i.test(s);
}

function clone(obj) {
  return obj == null ? obj : JSON.parse(JSON.stringify(obj));
}

function hasSeasonEpisodes(show, n) {
  const s = (show && show.seasons || []).find(x => x.season_number === n);
  return !!(s && Array.isArray(s.episodes) && s.episodes.length);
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

  function fromTmdbListItem(r) {
    return {
      media: "tv",
      id: r.id,
      name: r.name,
      year: (r.first_air_date || "").slice(0, 4) || "",
      overview: r.overview || "",
      poster: r.poster_path || r.poster || null,
      posterColor: "#2a2a3d",
      genres: (r.genre_names || (r.genres || []).map(g => g.name)).filter(Boolean),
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
      poster: next.poster || prev.poster
    };
  }

  function detailsSatisfied(cached, wantSeasons) {
    if (!cached || !(cached.seasons && cached.seasons.length)) return false;
    return wantSeasons.every(n => hasSeasonEpisodes(cached, n));
  }

  return {
    mock: !!mock,
    async search(query, opts = {}) {
      const q = String(query || "").trim();
      if (!q) return [];
      if (mock) return mockSearch(q);
      const key = normalizeName(q);
      if (searchCache.has(key) && opts.skipProviders) return clone(searchCache.get(key));
      const data = await tmdb("/search/tv", { query: q, language: "en-US" });
      const results = (data.results || []).slice(0, 12).map(fromTmdbListItem);
      searchCache.set(key, clone(results));
      if (!opts.skipProviders) {
        await Promise.all(results.slice(0, 8).map(async s => {
          try {
            const wp = await tmdb(`/tv/${s.id}/watch/providers`);
            s.providers = normalizeProviders(flattenProviders(wp));
          } catch { /* leave empty badges */ }
        }));
      }
      return results;
    },
    async lookupTitle(name) {
      const q = String(name || "").trim();
      if (!q) return null;
      const key = normalizeName(q);
      if (titleCache.has(key)) return clone(titleCache.get(key));
      if (mock) {
        const hits = mockSearch(q);
        const exact = hits.find(s => normalizeName(s.name) === key);
        const hit = exact || hits[0] || null;
        titleCache.set(key, hit);
        return clone(hit);
      }
      const hits = await this.search(q, { skipProviders: true });
      if (!hits.length) {
        titleCache.set(key, null);
        return null;
      }
      const exact = hits.find(s => normalizeName(s.name) === key);
      const starts = hits.find(s => normalizeName(s.name).startsWith(key) || key.startsWith(normalizeName(s.name)));
      const hit = exact || starts || hits[0];
      titleCache.set(key, hit);
      return clone(hit);
    },
    async details(id, opts = {}) {
      if (mock) {
        const s = MOCK_BY_ID[id] || MOCK_BY_ID[Number(id)];
        if (!s) throw new Error("Show not found");
        return s;
      }
      const sid = String(id);
      const wantSeasons = opts.light
        ? []
        : [...new Set((Array.isArray(opts.seasons) ? opts.seasons : []).map(Number).filter(n => n > 0))];
      const cached = detailsCache.get(sid);
      if (detailsSatisfied(cached, wantSeasons)) return clone(cached);

      const append = ["watch/providers", ...wantSeasons.map(n => "season/" + n)];
      const info = await tmdb(`/tv/${encodeURIComponent(sid)}`, {
        language: "en-US",
        append_to_response: append.join(",")
      });
      const show = fromTmdbListItem(info);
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
      show.genres = (info.genres || []).map(g => g.name);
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
      detailsCache.set(sid, clone(merged));
      return clone(merged);
    },
    async recommendations(showIds, serviceId) {
      if (mock) return MOCK_SHOWS;
      const { SERVICES } = await import("./providers.js");
      const svc = SERVICES.find(s => s.id === serviceId);
      if (!svc) return [];
      const discovered = await tmdb("/discover/tv", {
        watch_region: "US",
        with_watch_providers: String(svc.tmdb),
        with_watch_monetization_types: "flatrate",
        sort_by: "popularity.desc",
        language: "en-US"
      });
      const badge = normalizeProviders([{ provider_id: svc.tmdb, provider_name: svc.name }]);
      return (discovered.results || []).map(r => {
        const s = fromTmdbListItem(r);
        s.providers = badge;
        return s;
      });
    },
    allMock() {
      return MOCK_SHOWS.slice();
    }
  };
}

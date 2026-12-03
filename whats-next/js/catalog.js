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


/**
 * Catalog access. Live TMDB calls go through a same-origin or relay proxy so the
 * API key never sits in the page. Mock mode uses the built-in sample shows.
 */
export function createCatalog({ mock, apiBase }) {
  const base = String(apiBase || "").replace(/\/+$/, "");

  async function tmdb(path, params = {}) {
    const usp = new URLSearchParams(params);
    const url = `${base}/whatsnext/tmdb?path=${encodeURIComponent(path)}${usp.toString() ? "&" + usp.toString() : ""}`;
    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (res.ok) return res.json();
      if (res.status !== 429 && res.status < 500) break;
      await new Promise(ok => setTimeout(ok, 400 * (attempt + 1)));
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

  return {
    mock: !!mock,
    async search(query, opts = {}) {
      const q = String(query || "").trim();
      if (!q) return [];
      if (mock) return mockSearch(q);
      const data = await tmdb("/search/tv", { query: q, language: "en-US" });
      const results = (data.results || []).slice(0, 12).map(fromTmdbListItem);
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
      if (mock) {
        const hits = mockSearch(q);
        if (!hits.length) return null;
        const exact = hits.find(s => normalizeName(s.name) === normalizeName(q));
        return exact || hits[0];
      }
      const hits = await this.search(q, { skipProviders: true });
      if (!hits.length) return null;
      const exact = hits.find(s => normalizeName(s.name) === normalizeName(q));
      if (exact) return exact;
      const starts = hits.find(s => normalizeName(s.name).startsWith(normalizeName(q)) || normalizeName(q).startsWith(normalizeName(s.name)));
      return starts || hits[0];
    },
    async details(id, opts = {}) {
      if (mock) {
        const s = MOCK_BY_ID[id] || MOCK_BY_ID[Number(id)];
        if (!s) throw new Error("Show not found");
        return s;
      }
      const [info, wp] = await Promise.all([
        tmdb(`/tv/${encodeURIComponent(id)}`),
        tmdb(`/tv/${encodeURIComponent(id)}/watch/providers`).catch(() => null)
      ]);
      const show = fromTmdbListItem(info);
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
      // Episode names: requested seasons, or the last two (skipped on a light hydrate).
      if (!opts.light) {
        const want = Array.isArray(opts.seasons) && opts.seasons.length
          ? show.seasons.filter(s => opts.seasons.includes(s.season_number))
          : show.seasons.slice(-2);
        for (const s of want) {
          try {
            const season = await tmdb(`/tv/${encodeURIComponent(id)}/season/${s.season_number}`);
            s.episodes = (season.episodes || []).map(e => ({
              episode_number: e.episode_number,
              name: e.name || "",
              air_date: e.air_date || ""
            }));
            if (!s.episode_count && s.episodes.length) s.episode_count = s.episodes.length;
          } catch { /* leave counts only */ }
        }
      }
      return show;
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

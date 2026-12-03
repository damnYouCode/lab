import { MOCK_SHOWS, MOCK_BY_ID, mockSearch } from "./mock-data.js";
import { normalizeProviders } from "./providers.js";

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
      poster: r.poster_path || null,
      posterColor: "#2a2a3d",
      genres: (r.genre_names || (r.genres || []).map(g => g.name)).filter(Boolean),
      popularity: r.popularity || 0,
      providers: normalizeProviders(r.providers || []),
      seasons: r.seasons || [],
      seasonCount: r.number_of_seasons || (r.seasons || []).filter(s => s.season_number > 0).length,
      episodeCount: r.number_of_episodes || 0
    };
  }

  function flattenProviders(payload) {
    const us = payload && payload.results && payload.results.US;
    if (!us) return [];
    return [...(us.flatrate || []), ...(us.ads || [])];
  }

  return {
    mock: !!mock,
    async search(query) {
      const q = String(query || "").trim();
      if (!q) return [];
      if (mock) return mockSearch(q);
      const data = await tmdb("/search/tv", { query: q, language: "en-US" });
      const results = (data.results || []).slice(0, 12).map(fromTmdbListItem);
      await Promise.all(results.slice(0, 8).map(async s => {
        try {
          const wp = await tmdb(`/tv/${s.id}/watch/providers`);
          s.providers = normalizeProviders(flattenProviders(wp));
        } catch { /* leave empty badges */ }
      }));
      return results;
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
      // Episode names for the two most recent seasons (skipped on a light hydrate).
      if (!opts.light) {
        const recent = show.seasons.slice(-2);
        for (const s of recent) {
          try {
            const season = await tmdb(`/tv/${encodeURIComponent(id)}/season/${s.season_number}`);
            s.episodes = (season.episodes || []).map(e => ({
              episode_number: e.episode_number,
              name: e.name || ""
            }));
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

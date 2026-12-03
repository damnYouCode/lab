import { hasService } from "./providers.js";

/**
 * Suggest shows on a given service, based on genres of what the person already watches
 * (and wants / finished), scored against a catalog. Already-listed titles are skipped.
 */
export function ideasForService(serviceId, state, catalog, limit = 12) {
  const listed = new Set((state.shows || []).map(s => String(s.id)));
  const genreWeight = new Map();
  for (const s of state.shows || []) {
    const w = s.status === "watching" ? 3 : s.status === "want" ? 2 : 1;
    for (const g of s.genres || []) {
      genreWeight.set(g, (genreWeight.get(g) || 0) + w);
    }
  }
  const scored = [];
  for (const show of catalog || []) {
    if (listed.has(String(show.id))) continue;
    if (!hasService(show.providers, serviceId)) continue;
    let overlap = 0;
    for (const g of show.genres || []) overlap += genreWeight.get(g) || 0;
    const score = overlap * 4 + (show.popularity || 0);
    scored.push({ show, score, overlap });
  }
  scored.sort((a, b) => b.score - a.score || a.show.name.localeCompare(b.show.name));
  return scored.slice(0, limit);
}

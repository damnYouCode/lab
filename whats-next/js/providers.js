/** Services Len uses (US). Badges, Ideas tabs, and filters use only these six. */
export const SERVICES = [
  { id: "apple", name: "Apple TV+", tmdb: 350, color: "#a2aaad", short: "tv+" },
  { id: "netflix", name: "Netflix", tmdb: 8, color: "#e50914", short: "N" },
  { id: "hulu", name: "Hulu", tmdb: 15, color: "#1ce783", short: "h" },
  { id: "prime", name: "Prime Video", tmdb: 9, color: "#00a8e1", short: "P" },
  { id: "disney", name: "Disney+", tmdb: 337, color: "#113ccf", short: "D+" },
  { id: "max", name: "Max", tmdb: 1899, color: "#002be7", short: "M" }
];

export const SERVICE_BY_ID = Object.fromEntries(SERVICES.map(s => [s.id, s]));
export const SERVICE_BY_TMDB = Object.fromEntries(SERVICES.map(s => [s.tmdb, s]));

/** TMDB ids that map to the six services, including older sibling ids. */
export const TMDB_ALIASES = {
  2: "apple",      // Apple TV storefront; treat as Apple TV+
  350: "apple",    // Apple TV+
  8: "netflix",
  15: "hulu",
  9: "prime",
  119: "prime",
  337: "disney",
  1899: "max",
  384: "max"       // HBO Max legacy
};

/** Other services we may mention as plain text, never as badges or Ideas tabs. */
export const OTHER_TMDB_NAMES = {
  386: "Peacock",
  387: "Peacock",
  531: "Paramount+"
};

export function serviceFromTmdb(providerId) {
  const alias = TMDB_ALIASES[providerId];
  return alias ? SERVICE_BY_ID[alias] : null;
}

export function normalizeProviders(list) {
  const out = [];
  const seen = new Set();
  for (const p of list || []) {
    const tmdbId = p.provider_id ?? p.tmdb ?? (typeof p.id === "number" ? p.id : null);
    const svc = serviceFromTmdb(tmdbId);
    const otherName = OTHER_TMDB_NAMES[tmdbId];
    const id = svc ? svc.id : (otherName ? otherName.toLowerCase() : String(tmdbId ?? p.id ?? p.name));
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      tmdb: tmdbId ?? (svc && svc.tmdb) ?? null,
      name: svc ? svc.name : (otherName || p.provider_name || p.name || "Other"),
      logo: p.logo_path || null,
      color: svc ? svc.color : "#8a8aa3",
      short: svc ? svc.short : (otherName || p.provider_name || "?").slice(0, 2),
      primary: !!svc
    });
  }
  return out;
}

export function splitProviders(list) {
  const raw = list || [];
  const rows = raw.some(p => p && p.provider_id != null) ? normalizeProviders(raw) : raw;
  return {
    primary: rows.filter(p => SERVICE_BY_ID[p.id]),
    also: rows.filter(p => !SERVICE_BY_ID[p.id])
  };
}

export function hasService(providers, serviceId) {
  return (providers || []).some(p => p.id === serviceId);
}

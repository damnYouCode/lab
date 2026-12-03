/** Episode progress helpers. Season 0 (specials) is skipped. */

export function airSeasons(show) {
  return (show.seasons || []).filter(s => (s.season_number || 0) > 0 && (s.episode_count || 0) > 0);
}

export function episodeName(show, season, episode) {
  const s = (show.seasons || []).find(x => x.season_number === season);
  if (!s) return "";
  const ep = (s.episodes || []).find(e => e.episode_number === episode);
  return ep && ep.name ? ep.name : "";
}

export function seasonCount(show, season) {
  const s = (show.seasons || []).find(x => x.season_number === season);
  return s ? (s.episode_count || (s.episodes || []).length || 0) : 0;
}

/** Last completed episode, or null if nothing watched yet. */
export function lastWatched(show) {
  const p = show && show.progress;
  if (!p || !p.season || !p.episode) return null;
  return { season: p.season, episode: p.episode };
}

/**
 * The next episode to watch after `progress` (last completed).
 * If nothing watched yet, returns the first episode of the first airing season.
 * Returns null when the show is complete.
 */
export function nextEpisode(show, progress = lastWatched(show)) {
  const seasons = airSeasons(show);
  if (!seasons.length) return null;
  if (!progress) {
    const s = seasons[0];
    return { season: s.season_number, episode: 1, name: episodeName(show, s.season_number, 1) };
  }
  const count = seasonCount(show, progress.season);
  if (progress.episode < count) {
    const season = progress.season;
    const episode = progress.episode + 1;
    return { season, episode, name: episodeName(show, season, episode) };
  }
  const idx = seasons.findIndex(s => s.season_number === progress.season);
  const following = idx >= 0 ? seasons[idx + 1] : seasons.find(s => s.season_number > progress.season);
  if (!following) return null;
  return {
    season: following.season_number,
    episode: 1,
    name: episodeName(show, following.season_number, 1)
  };
}

export function isComplete(show, progress = lastWatched(show)) {
  return !!progress && !nextEpisode(show, progress);
}

export function formatSE(season, episode) {
  if (!season || !episode) return "";
  return `S${season} · E${episode}`;
}

export function upNextLine(show) {
  const n = nextEpisode(show);
  if (!n) return "You've finished this show";
  const title = n.name ? `  ${n.name}` : "";
  return `Next: ${formatSE(n.season, n.episode)}${title}`;
}

/** Advance last-watched to the current next episode. */
export function watchedNext(show) {
  const n = nextEpisode(show);
  if (!n) return { show, finished: true, next: null };
  const updated = {
    ...show,
    progress: { season: n.season, episode: n.episode },
    updatedAt: new Date().toISOString()
  };
  const after = nextEpisode(updated);
  if (!after) {
    updated.status = "finished";
  }
  return { show: updated, finished: !after, next: after };
}

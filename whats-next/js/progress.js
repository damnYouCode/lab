/** Episode progress helpers. Season 0 (specials) is skipped. */

const ENDED_STATUS = /^(ended|canceled|cancelled)$/i;

export function showEnded(show) {
  if (!show) return false;
  if (show.ended === true) return true;
  if (show.ended === false) return false;
  const s = String(show.tmdbStatus || show.showStatus || "");
  if (ENDED_STATUS.test(s)) return true;
  if (show.inProduction === true) return false;
  if (/returning|in production|planned|pilot/i.test(s)) return false;
  return false;
}

export function airSeasons(show) {
  return (show.seasons || []).filter(s => (s.season_number || 0) > 0 && (s.episode_count || (s.episodes || []).length || 0) > 0);
}

export function episodeName(show, season, episode) {
  const s = (show.seasons || []).find(x => x.season_number === season);
  if (!s) return "";
  const ep = (s.episodes || []).find(e => e.episode_number === episode);
  return ep && ep.name ? ep.name : "";
}

export function seasonCount(show, season) {
  const s = (show.seasons || []).find(x => x.season_number === season);
  if (!s) return 0;
  const reported = s.episode_count || 0;
  const eps = s.episodes || [];
  const withDates = eps.filter(e => e.air_date);
  // Only trust an aired-by-date count when we have a complete episode list.
  // A partial list (import stubs, last-two-seasons fetch gaps) must not look like the finale.
  if (withDates.length && (reported === 0 || eps.length >= reported)) {
    const today = new Date().toISOString().slice(0, 10);
    return withDates.filter(e => String(e.air_date).slice(0, 10) <= today).length;
  }
  return reported || eps.length || 0;
}

function airedEpisodeCount(season) {
  const eps = season && season.episodes;
  if (!Array.isArray(eps) || !eps.length) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const withDates = eps.filter(e => e.air_date);
  if (withDates.length) return withDates.filter(e => String(e.air_date).slice(0, 10) <= today).length;
  return eps.length;
}

/** Last aired episode of the latest season that has episodes, or null. */
export function lastAiredEpisode(show) {
  const seasons = airSeasons(show);
  if (!seasons.length) return null;
  const last = seasons[seasons.length - 1];
  const count = seasonCount(show, last.season_number);
  if (!count) return null;
  return { season: last.season_number, episode: count };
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
 * If season data is missing, returns { unknown: true } — not "finished".
 * If the show is caught up but has not ended, returns { waiting: true }.
 * Returns null only when the show has ended and the last aired episode is watched.
 */
export function nextEpisode(show, progress = lastWatched(show)) {
  const seasons = airSeasons(show);
  if (!seasons.length) {
    // Don't leave the card stuck on "Looking up episodes" with no hint.
    // If we already know last watched, show a provisional next episode until
    // TMDB season lists arrive. A failed lookup gets a retry flag.
    if (progress && progress.season && progress.episode) {
      return {
        season: progress.season,
        episode: progress.episode + 1,
        provisional: true,
        failed: !!show.lookupError
      };
    }
    if (show && show.lookupError) return { unknown: true, failed: true };
    return { unknown: true };
  }
  if (!progress) {
    const s = seasons[0];
    return { season: s.season_number, episode: 1, name: episodeName(show, s.season_number, 1) };
  }
  const count = seasonCount(show, progress.season);
  if (count && progress.episode < count) {
    const season = progress.season;
    const episode = progress.episode + 1;
    return { season, episode, name: episodeName(show, season, episode) };
  }
  const idx = seasons.findIndex(s => s.season_number === progress.season);
  const following = idx >= 0 ? seasons[idx + 1] : seasons.find(s => s.season_number > progress.season);
  if (following && seasonCount(show, following.season_number) > 0) {
    return {
      season: following.season_number,
      episode: 1,
      name: episodeName(show, following.season_number, 1)
    };
  }
  if (showEnded(show)) return null;
  return { waiting: true, season: progress.season, episode: progress.episode };
}

export function isCaughtUp(show, progress = lastWatched(show)) {
  const n = nextEpisode(show, progress);
  return !!progress && !!(n && n.waiting);
}

export function isComplete(show, progress = lastWatched(show)) {
  if (!progress) return false;
  const n = nextEpisode(show, progress);
  return showEnded(show) && (!n || n.waiting);
}

/** Watching vs finished, without treating missing data as done. */
export function evaluateProgress(show, progress = lastWatched(show)) {
  const next = nextEpisode({ ...show, progress }, progress);
  const ended = showEnded(show);
  const caughtUp = !!(progress && next && next.waiting);
  const finished = !!(progress && ended && (!next || next.waiting));
  return {
    status: finished ? "finished" : "watching",
    caughtUp,
    finished,
    unknown: !!(next && next.unknown),
    next
  };
}

export function formatSE(season, episode) {
  if (!season || !episode) return "";
  return `S${season} · E${episode}`;
}

export function upNextLine(show) {
  const n = nextEpisode(show);
  if (n && n.unknown && n.failed) return "Couldn't look up episodes — try again";
  if (n && n.unknown) return "Next episode will show up once details load";
  if (n && n.waiting) return "Caught up, waiting for new episodes";
  if (!n) return "You've finished this show";
  const title = n.name ? `  ${n.name}` : "";
  return `Next: ${formatSE(n.season, n.episode)}${title}`;
}

/** Advance last-watched to the current next episode. */
export function watchedNext(show) {
  const n = nextEpisode(show);
  if (!n) {
    const finished = showEnded(show);
    const updated = finished && show.status !== "finished"
      ? { ...show, status: "finished", updatedAt: new Date().toISOString() }
      : show;
    return { show: updated, finished, next: null };
  }
  if (n.unknown || n.waiting) {
    return { show, finished: false, next: n };
  }
  const updated = {
    ...show,
    progress: { season: n.season, episode: n.episode },
    updatedAt: new Date().toISOString()
  };
  const after = nextEpisode(updated);
  if (!after && showEnded(updated)) {
    updated.status = "finished";
    return { show: updated, finished: true, next: null };
  }
  return { show: updated, finished: false, next: after };
}

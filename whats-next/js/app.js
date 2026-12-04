import { SERVICES, splitProviders } from "./providers.js";
import { nextEpisode, upNextLine, formatSE, episodeName, evaluateProgress } from "./progress.js";
import { demoState } from "./mock-data.js";
import {
  STORAGE_KEY, emptyState, loadState, readStore, writeStore, deviceId,
  listShows, getShow, upsertShow, removeShow, clearShows, setStatus, markWatchedNext, mergeStates, syncKey,
  mediaType, tmdbNumericId,
  makeBackupCode, parseBackupCode, adoptBackupIds, RESCUE_KEY
} from "./store.js";
import { parseNetflixCsv, guessFromRows, parseTitle, normalizeName, statusForImport } from "./csv.js";
import { ideasForService } from "./ideas.js";
import { createCatalog, tmdbImageUrl, mapPool } from "./catalog.js";
import { filterShows, genresInList, genreCounts, genreIdsForName, formatRuntime, MERGED_GENRES } from "./filters.js";
import { createSync, defaultRelayUrl } from "./sync.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

const params = new URLSearchParams(location.search);
const forcedMock = params.get("mock") === "1" || params.get("mock") === "true";
const wantDemo = params.get("demo") === "1";

let config = { mock: false, hasKey: false };
let listQuery = "";
let listGenres = [];
let listType = "all";
let genreLists = MERGED_GENRES;
let catalog = createCatalog({ mock: false, apiBase: defaultRelayUrl().replace(/\/+$/, "") });
let state = emptyState();
let view = "watching";
let ideaService = "apple";
let ideaType = "all";
let ideaGenre = "";
const ideaExtra = new Map(); // "service|genre|type" -> extra titles fetched for a thin genre
const ideaFetching = new Set();
const IDEA_LIMIT = 24;
const IDEA_THIN = 6;
let pendingGuesses = [];
let openShowId = null;
let sync = null;

function toast(m, ms) {
  const t = $("toast");
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms || 2400);
}
function show(id) { $(id).classList.add("show"); }
function hide(id) { $(id).classList.remove("show"); }

function persist() {
  state = writeStore(state);
  if (sync) sync.queuePush(state);
}

function monogram(name) {
  const cleaned = String(name || "").replace(/^(the|a|an)\s+/i, "").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return cleaned.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?";
}
function posterHTML(show, cls = "poster") {
  const letter = esc(monogram(show.name));
  const color = show.posterColor || "#2a2a3d";
  const src = posterUrl(show);
  const img = src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" decoding="async">` : "";
  return `<div class="${cls}" style="background:${esc(color)}">${img}<span class="ph" aria-hidden="true">${letter}</span></div>`;
}
function posterUrl(show) {
  if (!show) return "";
  return tmdbImageUrl(show.poster || show.poster_path);
}
function logosHTML(providers, withCredit) {
  const { primary, also } = splitProviders(providers || []);
  if (!primary.length && !also.length) return "";
  const logos = primary.map(p => {
    if (p.logo) {
      const src = tmdbImageUrl(p.logo, "w45");
      return `<span class="logo" title="${esc(p.name)}"><img src="${esc(src)}" alt="${esc(p.name)}" referrerpolicy="no-referrer" decoding="async"></span>`;
    }
    return `<span class="logo" title="${esc(p.name)}" style="background:${esc(p.color || "#8a8aa3")}">${esc(p.short || p.name)}</span>`;
  }).join("");
  const alsoLine = also.length
    ? `<div class="also">${primary.length ? "Also on" : "On"} ${esc(also.map(p => p.name).join(", "))}</div>`
    : "";
  const credit = withCredit && (primary.length || also.length)
    ? `<div class="jw">Data from <a href="https://www.justwatch.com" target="_blank" rel="noopener">JustWatch</a></div>`
    : "";
  return `${logos ? `<div class="providers">${logos}</div>` : ""}${alsoLine}${credit}`;
}

function countsLine(show) {
  const bits = [];
  if (show.year) bits.push(String(show.year));
  if (mediaType(show) === "movie") {
    const rt = formatRuntime(show.runtime);
    if (rt) bits.push(rt);
    bits.push("Movie");
    return bits.join(" · ");
  }
  if (show.seasonCount) bits.push(show.seasonCount + (show.seasonCount === 1 ? " season" : " seasons"));
  if (show.episodeCount) bits.push(show.episodeCount + (show.episodeCount === 1 ? " episode" : " episodes"));
  return bits.join(" · ");
}

function render() {
  $("subtitle").textContent = {
    watching: "Shows you're in the middle of",
    want: "Saved for later",
    finished: "All done",
    ideas: "Ideas on each service"
  }[view] || "Your shows";

  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("on", t.dataset.v === view));
  const pills = $("servicepills");
  pills.classList.toggle("hidden", view !== "ideas");
  if (view === "ideas") {
    pills.innerHTML = SERVICES.map(s =>
      `<button class="pill${s.id === ideaService ? " on" : ""}" data-svc="${s.id}" type="button">${esc(s.name)}</button>`
    ).join("");
  }

  const main = $("main");
  $("ideafilters").classList.toggle("hidden", view !== "ideas");
  if (view === "ideas") {
    hideListFilters();
    renderIdeas(main);
  } else {
    renderListFilters();
    renderList(main, view);
  }

  updateSyncLine();
}

function updateSyncLine() {
  const el = $("syncstat");
  if (!el) return;
  const info = sync ? sync.info() : { status: "local" };
  const count = (state.shows || []).length;
  let msg = "Saved on this device.";
  if (info.status === "synced" && info.at) {
    const when = new Date(info.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    msg = count ? `Saved on this device and backed up (${when}).` : "Saved on this device.";
  } else if (count && (info.status === "queued" || info.status === "error")) {
    msg = "Saved on this device. Backup hasn't gone through yet — it will try again.";
  }
  el.textContent = msg;
}

function hideListFilters() {
  const bar = $("listfilters");
  if (bar) bar.classList.add("hidden");
}

function renderListFilters() {
  const bar = $("listfilters");
  if (!bar) return;
  bar.classList.remove("hidden");
  const input = $("listq");
  if (input && document.activeElement !== input) input.value = listQuery;
  const clear = $("listqclear");
  if (clear) clear.classList.toggle("hidden", !String(listQuery || "").trim());

  const types = $("typepills");
  if (types) {
    const opts = [
      ["all", "All"],
      ["tv", "TV"],
      ["movie", "Movies"]
    ];
    types.innerHTML = opts.map(([id, label]) =>
      `<button class="pill${listType === id ? " on" : ""}" data-type="${id}" type="button">${esc(label)}</button>`
    ).join("");
  }

  // Genres on the titles in this tab, in a native drop-down (iOS shows its scroll wheel).
  const tabItems = listShows(state, view);
  const counts = genreCounts(tabItems, genreLists);
  const current = listGenres[0] || "";
  if (current && !counts.some(c => c.name === current)) counts.unshift({ name: current, count: 0 });
  const wrap = $("genrewrap");
  const sel = $("genreselect");
  if (wrap && sel) {
    wrap.classList.toggle("hidden", !counts.length && !current);
    sel.innerHTML = `<option value="">All genres</option>` +
      counts.map(c => `<option value="${esc(c.name)}">${esc(c.name)} (${c.count})</option>`).join("");
    sel.value = current;
    wrap.classList.toggle("on", !!current);
    $("genrelabel").textContent = current || "All genres";
  }
}

function renderList(main, status) {
  const items = listShows(state, status);
  const filtered = filterShows(items, { query: listQuery, genres: listGenres, type: listType }, genreLists);
  const active = !!(String(listQuery || "").trim() || listGenres.length || (listType && listType !== "all"));
  if (!items.length) {
    const copy = {
      watching: ["Nothing here yet", "Search for a show or movie, or import your Netflix viewing activity."],
      want: ["No saved titles", "Add something you want to watch later."],
      finished: ["No finished titles yet", "When you finish a series or watch a movie, it will land here."]
    }[status];
    main.innerHTML = `<div class="empty"><b>${copy[0]}</b>${copy[1]}</div>`;
    return;
  }
  if (!filtered.length && active) {
    main.innerHTML = `<div class="empty"><b>Nothing matches</b>Try a different search, or clear the filters to see everything in this list.</div>`;
    return;
  }
  main.innerHTML = filtered.map(cardHTML).join("");
}

function cardHTML(show) {
  const isMov = mediaType(show) === "movie";
  const next = isMov ? null : nextEpisode(show);
  const up = isMov
    ? (show.status === "finished" ? "Watched" : "Want to watch")
    : (show.status === "watching" ? upNextLine(show) : (show.status === "finished" ? "Finished" : "Not started yet"));
  const watchingBtn = () => {
    if (next && next.failed) return `<button class="watchbtn" data-act="retry-lookup" data-id="${esc(show.id)}" type="button">Retry lookup</button>`;
    if (next && next.unknown) return `<button class="watchbtn" type="button" disabled>Looking up episodes</button>`;
    if (next && next.waiting) return `<button class="watchbtn" type="button" disabled>Caught up, waiting for new episodes</button>`;
    if (next) return `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button">Watched next ep</button>`;
    return `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button" disabled>You've finished this show</button>`;
  };
  const btn = isMov ? "" : (show.status === "watching" ? watchingBtn() : "");
  const secondary = show.status === "want"
    ? (isMov
      ? `<button class="watchbtn" data-act="watched-movie" data-id="${esc(show.id)}" type="button">Mark as watched</button>`
      : `<div class="rowbtns"><button class="mini" data-act="start" data-id="${esc(show.id)}" type="button">Start watching</button></div>`)
    : "";
  return `<article class="card" data-open="${esc(show.id)}">
    ${posterHTML(show)}
    <div class="body">
      <div class="name">${esc(show.name)}</div>
      <div class="meta">${esc(countsLine(show))}</div>
      <div class="upnext${next && !next.waiting && !next.unknown ? "" : " done"}">${esc(up)}</div>
      ${logosHTML(show.providers, false)}
      ${btn}${secondary}
    </div>
  </article>`;
}

/** Every idea for this service, before the TV/Movies and genre picks. */
function ideaPool() {
  const base = catalog.mock ? catalog.allMock() : (renderIdeas._live || []);
  const extra = [];
  for (const [k, list] of ideaExtra) if (k.startsWith(ideaService + "|")) extra.push(...list);
  const seen = new Set();
  const pool = [];
  for (const s of [...base, ...extra]) {
    if (seen.has(String(s.id))) continue;
    seen.add(String(s.id));
    pool.push(s);
  }
  return ideasForService(ideaService, state, pool, 500).map(x => x.show);
}

function renderIdeaFilters(pool) {
  const types = $("ideatypepills");
  if (types) {
    types.innerHTML = [["all", "All"], ["tv", "TV"], ["movie", "Movies"]].map(([id, label]) =>
      `<button class="pill${ideaType === id ? " on" : ""}" data-ideatype="${id}" type="button">${esc(label)}</button>`).join("");
  }
  // Genres present in the current ideas (after TV/Movies), like the list tabs.
  const counts = genreCounts(filterShows(pool, { query: "", genres: [], type: ideaType }, genreLists), genreLists);
  if (ideaGenre && !counts.some(c => c.name === ideaGenre)) counts.unshift({ name: ideaGenre, count: 0 });
  const wrap = $("ideagenrewrap");
  const sel = $("ideagenreselect");
  if (wrap && sel) {
    wrap.classList.toggle("hidden", !counts.length && !ideaGenre);
    sel.innerHTML = `<option value="">All genres</option>` +
      counts.map(c => `<option value="${esc(c.name)}">${esc(c.name)} (${c.count})</option>`).join("");
    sel.value = ideaGenre;
    wrap.classList.toggle("on", !!ideaGenre);
    $("ideagenrelabel").textContent = ideaGenre || "All genres";
  }
}

function renderIdeas(main) {
  const svc = SERVICES.find(s => s.id === ideaService);
  const svcName = svc ? svc.name : "this service";
  const pool = ideaPool();
  renderIdeaFilters(pool);
  const filtered = filterShows(pool, { query: "", genres: ideaGenre ? [ideaGenre] : [], type: ideaType }, genreLists);
  const ideas = filtered.slice(0, IDEA_LIMIT);
  if (ideaGenre && filtered.length < IDEA_THIN) fetchMoreIdeas();
  const fetchKey = ideaService + "|" + ideaGenre + "|" + ideaType;
  if (!ideas.length) {
    const what = ideaType === "movie" ? "movies" : ideaType === "tv" ? "shows" : "ideas";
    main.innerHTML = (ideaGenre || ideaType !== "all")
      ? `<div class="empty"><b>${ideaFetching.has(fetchKey) ? "Looking for more…" : `No ${esc(ideaGenre ? ideaGenre + " " : "")}${what} on ${esc(svcName)} right now`}</b>Try another genre, switch TV / Movies, or pick All genres.</div>`
      : `<div class="empty"><b>No ideas on ${esc(svcName)} yet</b>Add a few shows you like, or search and save some titles, and suggestions will show up here.</div>`;
    return;
  }
  main.innerHTML = `<div class="grid">${ideas.map(show => `
    <button class="tile" data-open="${esc(show.id)}" type="button">
      <div class="art" style="background:${esc(show.posterColor || "#2a2a3d")}">${posterUrl(show) ? `<img src="${esc(posterUrl(show))}" alt="" referrerpolicy="no-referrer" decoding="async">` : ""}<span class="ph">${esc(monogram(show.name))}</span></div>
      <div class="info">
        <div class="name">${esc(show.name)}</div>
        <div class="meta">${esc(countsLine(show))}</div>
        ${logosHTML(show.providers, false)}
      </div>
    </button>`).join("")}</div>
    <div class="jw">Ideas use shows already on your lists, plus popular titles on ${esc(svcName)}. Data from <a href="https://www.justwatch.com" target="_blank" rel="noopener">JustWatch</a>.</div>`;
}

/** A picked genre left only a few ideas: ask TMDB for more in that genre on this service. */
async function fetchMoreIdeas() {
  if (catalog.mock || !ideaGenre) return;
  const key = ideaService + "|" + ideaGenre + "|" + ideaType;
  if (ideaExtra.has(key) || ideaFetching.has(key)) return;
  const genreIds = genreIdsForName(ideaGenre, genreLists);
  if (!genreIds.length) return;
  ideaFetching.add(key);
  try {
    const more = await catalog.recommendations([], ideaService, { genreIds, type: ideaType, pages: 2, lists: genreLists });
    ideaExtra.set(key, more);
  } catch (e) {
    ideaExtra.set(key, []);
  } finally {
    ideaFetching.delete(key);
    if (view === "ideas") render();
  }
}

async function refreshLiveIdeas() {
  if (catalog.mock) return;
  const ids = (state.shows || []).filter(s => s.status === "watching" || s.status === "want").map(s => s.id);
  try {
    renderIdeas._live = await catalog.recommendations(ids, ideaService, { lists: genreLists });
    if (view === "ideas") render();
  } catch (e) { /* keep last */ }
}

function renderDetail(item) {
  const on = getShow(state, item.id);
  const status = on ? on.status : "";
  const isMov = mediaType(item) === "movie" || mediaType(on || {}) === "movie";
  const next = isMov ? null : nextEpisode(on || item);
  const statusBtns = isMov
    ? `<button class="mini${status === "want" ? " on" : ""}" data-act="status" data-status="want" data-id="${esc(item.id)}" type="button">Want to Watch</button>
      <button class="mini${status === "finished" ? " on" : ""}" data-act="status" data-status="finished" data-id="${esc(item.id)}" type="button">Watched</button>`
    : `<button class="mini${status === "watching" ? " on" : ""}" data-act="status" data-status="watching" data-id="${esc(item.id)}" type="button">Watching</button>
      <button class="mini${status === "want" ? " on" : ""}" data-act="status" data-status="want" data-id="${esc(item.id)}" type="button">Want to Watch</button>
      <button class="mini${status === "finished" ? " on" : ""}" data-act="status" data-status="finished" data-id="${esc(item.id)}" type="button">Finished</button>`;
  const panel = $("detailpanel");
  panel.innerHTML = `
    <div style="display:flex;gap:14px;align-items:flex-start">
      ${posterHTML(item)}
      <div style="flex:1;min-width:0">
        <h2>${esc(item.name)}${isMov ? `<span class="mediabag">Movie</span>` : ""}</h2>
        <div class="sub">${esc(countsLine(item))}</div>
        ${logosHTML(item.providers, true)}
      </div>
    </div>
    <p class="sub" style="margin-top:12px;line-height:1.45">${esc(item.overview || "")}</p>
    ${on && on.status === "watching" && !isMov ? `<div class="upnext" style="margin:8px 0">${esc(upNextLine(on))}</div>
      ${next ? `<button class="big" data-act="watched" data-id="${esc(item.id)}" type="button">Watched next ep</button>` : ""}` : ""}
    ${on && isMov && on.status === "want" ? `<button class="big" data-act="watched-movie" data-id="${esc(item.id)}" type="button">Mark as watched</button>` : ""}
    <div class="rowbtns" style="margin-top:10px">
      ${statusBtns}
    </div>
    ${on ? `<button class="ghost warnb" data-act="remove" data-id="${esc(item.id)}" type="button">Remove from my lists</button>` : ""}
    <button class="ghost" id="detailclose" type="button">Close</button>
  `;
  show("detailsheet");
  openShowId = item.id;
  $("detailclose").onclick = () => { hide("detailsheet"); openShowId = null; };
}

async function openShow(id) {
  let show = getShow(state, id);
  if (show) renderDetail(show);
  try {
    const media = show ? mediaType(show) : (String(id).startsWith("movie:") ? "movie" : "tv");
    const fresh = await catalog.details(id, { media });
    show = show ? { ...fresh, status: show.status, progress: show.progress, addedAt: show.addedAt, service: show.service, isMovie: fresh.isMovie || show.isMovie, media: fresh.media || show.media } : fresh;
    if (openShowId == null || String(openShowId) === String(id)) renderDetail(show);
  } catch (e) {
    if (!show) toast("Couldn't open that show");
  }
}

async function addToList(id, status) {
  let show = getShow(state, id);
  if (!show) {
    try { show = await catalog.details(id, { media: String(id).startsWith("movie:") ? "movie" : "tv" }); }
    catch (e) { toast("Couldn't add that title"); return; }
  }
  const isMov = mediaType(show) === "movie";
  const nextStatus = isMov && status === "watching" ? "want" : status;
  const progress = isMov ? null : (nextStatus === "finished" ? finishProgress(show) : (show.progress || null));
  state = upsertShow(state, { ...show, status: nextStatus, progress, isMovie: isMov, media: isMov ? "movie" : "tv", service: (show.providers && show.providers[0] && show.providers[0].id) || show.service || "" });
  persist();
  render();
  toast(nextStatus === "watching" ? "Added to Watching" : nextStatus === "want" ? "Added to Want to Watch" : (isMov ? "Marked watched" : "Marked finished"));
}

function finishProgress(show) {
  const seasons = (show.seasons || []).filter(s => s.season_number > 0);
  if (!seasons.length) return { season: 1, episode: 1 };
  const last = seasons[seasons.length - 1];
  return { season: last.season_number, episode: last.episode_count || 1 };
}

async function searchShows() {
  const q = $("q").value.trim();
  const box = $("searchlist");
  const msg = $("searchmsg");
  if (!catalog.mock && !config.hasKey) {
    msg.textContent = "Show search is coming online soon.";
    box.innerHTML = "";
    return;
  }
  if (!q) { msg.textContent = "Type a show or movie name."; box.innerHTML = ""; return; }
  msg.textContent = "Searching…";
  try {
    const hits = await catalog.search(q);
    msg.textContent = hits.length ? `${hits.length} title${hits.length === 1 ? "" : "s"}` : "No titles found.";
    box.innerHTML = hits.map(s => `
      <button class="result" data-open="${esc(s.id)}" type="button">
        ${posterHTML(s)}
        <div class="body">
          <div class="name">${esc(s.name)}${mediaType(s) === "movie" ? `<span class="mediabag">Movie</span>` : `<span class="mediabag">TV</span>`}</div>
          <div class="meta">${esc(countsLine(s))}</div>
          ${logosHTML(s.providers, true)}
        </div>
      </button>`).join("");
  } catch (e) {
    msg.textContent = "Search didn't work. Try again in a moment.";
    box.innerHTML = "";
  }
}

function seasonOptions(show, selected) {
  const seasons = (show && show.seasons || []).filter(s => (s.season_number || 0) > 0);
  const nums = seasons.length ? seasons.map(s => s.season_number) : [1, 2, 3, 4, 5, 6, 7, 8];
  if (selected && !nums.includes(Number(selected))) nums.unshift(Number(selected));
  return nums.map(n => `<option value="${n}"${Number(selected) === n ? " selected" : ""}>Season ${n}</option>`).join("");
}
function episodeOptions(show, season, selected) {
  const s = ((show && show.seasons) || []).find(x => x.season_number === Number(season));
  const count = s ? (s.episode_count || (s.episodes || []).length || 24) : 24;
  const n = Math.max(count, Number(selected) || 1, 1);
  return Array.from({ length: n }, (_, i) => i + 1)
    .map(e => `<option value="${e}"${Number(selected) === e ? " selected" : ""}>Episode ${e}</option>`)
    .join("");
}

function renderReview(guesses) {
  pendingGuesses = guesses;
  const panel = $("reviewpanel");
  if (!guesses.length) {
    panel.innerHTML = `<h2>Nothing to import</h2><div class="sub">That file didn't have any titles we could read. It should be the Viewing activity spreadsheet from Netflix, with Title and Date columns.</div><button class="ghost" id="reviewclose" type="button">Close</button>`;
    $("reviewclose").onclick = () => hide("reviewsheet");
    return;
  }
  panel.classList.add("review");
  panel.innerHTML = `
    <h2>Review import</h2>
    <div class="sub">We guessed these titles from your Netflix file. Movies start as Watched — switch any movie to Want to watch before you save if you have not seen it yet. Uncheck anything you don't want, and fix a season or episode if the guess is off, then save.</div>
    <div class="reviewlist" id="guesslist">${guesses.map((g, i) => guessHTML(g, i)).join("")}</div>
    <div class="reviewacts">
      <button class="big" id="reviewsave" type="button" style="margin-top:0">Save to my lists</button>
      <button class="ghost" id="reviewclose" type="button">Cancel</button>
    </div>
  `;
  $("reviewsave").onclick = saveImport;
  $("reviewclose").onclick = () => hide("reviewsheet");
  panel.querySelectorAll("select[data-f=season]").forEach(sel => {
    sel.addEventListener("change", () => {
      const i = Number(sel.dataset.i);
      const g = pendingGuesses[i];
      if (!g) return;
      g.season = Number(sel.value) || g.season;
      const ep = panel.querySelector(`select[data-i="${i}"][data-f=episode]`);
      if (ep) ep.innerHTML = episodeOptions(g.match, g.season, g.episode);
    });
  });
  const syncIncluded = () => {
    panel.querySelectorAll("input.sel").forEach(box => {
      const gg = pendingGuesses[Number(box.dataset.i)];
      if (gg) gg.included = box.checked;
    });
  };
  panel.querySelectorAll("input.sel").forEach(box => {
    box.addEventListener("change", syncIncluded);
  });
  panel.querySelectorAll("select[data-f]").forEach(sel => {
    sel.addEventListener("change", () => {
      const i = Number(sel.dataset.i);
      const g = pendingGuesses[i];
      if (!g) return;
      if (sel.dataset.f === "season") g.season = Number(sel.value) || null;
      if (sel.dataset.f === "episode") { g.episode = Number(sel.value) || null; g.estimated = false; }
      if (sel.dataset.f === "status") {
        g.status = sel.value;
        syncIncluded();
        renderReview(pendingGuesses);
        return;
      }
      if (sel.dataset.f === "media") {
        g.isMovie = sel.value === "movie";
        g.ambiguous = false;
        g.match = g.isMovie ? (g.movieMatch || g.match) : (g.tvMatch || g.match);
        if (g.isMovie) {
          g.season = null;
          g.episode = null;
          g.status = "finished";
        } else if (g.status === "finished" && !g.season) {
          g.status = "watching";
        }
        renderReview(pendingGuesses);
      }
    });
  });
}

function guessHTML(g, i) {
  const se = g.isMovie
    ? "Movie"
    : (g.season && g.episode ? formatSE(g.season, g.episode) : g.season ? "S" + g.season : "Progress unknown");
  const label = g.isMovie
    ? (g.status === "want" ? "Want to watch" : "Watched")
    : (g.status === "finished" ? "Finished" : (g.caughtUp ? "Caught up" : "Watching"));
  const when = g.date ? g.date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : g.dateText;
  const poster = posterHTML(g.match || { name: g.showName, poster: null });
  const showMediaPick = !!(g.ambiguous || g.isMovie || (g.tvMatch && g.movieMatch));
  const mediaPick = showMediaPick ? `<select data-i="${i}" data-f="media" aria-label="TV or movie"><option value="tv"${g.isMovie ? "" : " selected"}>TV show</option><option value="movie"${g.isMovie ? " selected" : ""}>Movie</option></select>` : "";
  const pick = g.isMovie ? `
      <div class="importpick">
        ${mediaPick}
        <select data-i="${i}" data-f="status" aria-label="List">${g.status === "want" ? `<option value="want" selected>Want to watch</option><option value="finished">Watched</option>` : `<option value="want">Want to watch</option><option value="finished" selected>Watched</option>`}</select>
      </div>
      ${g.ambiguous ? `<div class="estflag">This could be a TV show or a movie — pick the right one if the guess is off.</div>` : ""}` : `
      <div class="importpick">
        ${mediaPick}
        <select data-i="${i}" data-f="season" aria-label="Season">${seasonOptions(g.match, g.season)}</select>
        <select data-i="${i}" data-f="episode" aria-label="Episode">${episodeOptions(g.match, g.season, g.episode)}</select>
        <select data-i="${i}" data-f="status" aria-label="List">${g.status === "finished" ? `<option value="watching">Watching</option><option value="finished" selected>Finished</option>` : `<option value="watching" selected>Watching</option><option value="finished">Finished</option>`}</select>
      </div>
      ${g.estimated ? `<div class="estflag">Estimated from ${g.episode} episode${g.episode === 1 ? "" : "s"} in your file — adjust if that's not right.</div>` : ""}`;
  return `<label class="guess">
    <input class="sel" type="checkbox" data-i="${i}" ${g.included ? "checked" : ""}>
    ${poster}
    <div style="flex:1;min-width:0">
      <h3>${esc(g.showName)}</h3>
      <div class="meta">${esc(label)} · ${esc(se)}${g.episodeName ? " · " + esc(g.episodeName) : ""} · ${esc(g.plays)} play${g.plays === 1 ? "" : "s"} · last ${esc(when)}</div>
      ${pick}
    </div>
  </label>`;
}

async function saveImport() {
  const boxes = [...document.querySelectorAll("#guesslist input[type=checkbox]")];
  let added = 0;
  for (const box of boxes) {
    const g = pendingGuesses[Number(box.dataset.i)];
    if (!g || !box.checked) continue;
    let show = g.match;
    if (!show) {
      show = {
        id: (g.isMovie ? "csv:movie:" : "csv:") + normalizeName(g.showName).replace(/\s+/g, "-"),
        name: g.showName,
        year: "",
        overview: "Added from a Netflix viewing file.",
        poster: null,
        posterColor: "#2a2a3d",
        genres: [],
        genreIds: [],
        providers: [{ id: "netflix", name: "Netflix", color: "#e50914", short: "N", tmdb: 8, logo: null }],
        seasons: [],
        seasonCount: g.season || 0,
        episodeCount: 0,
        ended: !!g.isMovie,
        isMovie: !!g.isMovie,
        media: g.isMovie ? "movie" : "tv"
      };
    } else if (!catalog.mock && needsTmdbHydrate(show)) {
      try { show = await catalog.details(show.id, { media: g.isMovie || mediaType(show) === "movie" ? "movie" : "tv", seasons: g.season ? [g.season] : undefined }); } catch (e) { /* keep match */ }
    }
    const progress = g.season && g.episode ? { season: g.season, episode: g.episode } : null;
    const status = statusForImport(g, show);
    state = upsertShow(state, {
      ...show,
      status,
      progress: g.isMovie ? null : progress,
      service: "netflix",
      source: "netflix-csv",
      isMovie: !!g.isMovie,
      media: g.isMovie ? "movie" : (show.media || "tv"),
      estimated: !!g.estimated
    });
    added++;
  }
  persist();
  hide("reviewsheet");
  view = "watching";
  render();
  toast(added ? `Saved ${added} show${added === 1 ? "" : "s"}` : "Nothing was saved");
  hydrateListed();
}

async function catalogForImport(rows, onProgress) {
  const names = [...new Set(rows.map(r => r.showName).filter(Boolean))];
  if (catalog.mock) return catalog.allMock();
  const found = [];
  const seen = new Set();
  const add = async (hit, seasons) => {
    if (!hit || seen.has(String(hit.id))) return;
    seen.add(String(hit.id));
    const media = mediaType(hit) === "movie" ? "movie" : "tv";
    found.push(await catalog.details(hit.id, { media, seasons: media === "tv" ? seasons : undefined }));
  };
  await mapPool(names, 3, async name => {
    const related = rows.filter(r => normalizeName(r.showName) === normalizeName(name));
    const looksMovie = related.some(r => r.isMovie) || related.every(r => r.isMovie);
    const looksTv = related.some(r => !r.isMovie);
    const seasons = [...new Set(related.map(r => r.season).filter(Boolean))];
    if (looksMovie) {
      const both = await catalog.lookupBoth(name);
      if (both.movie) await add(both.movie, []);
      if (both.tv) await add(both.tv, seasons);
    } else if (looksTv) {
      const hit = await catalog.lookupTitle(name, { media: "tv" });
      await add(hit, seasons);
    }
  }, onProgress);
  return found;
}

function handleFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const msg = $("importpanel") ? $("importpanel").querySelector(".sub") : null;
    const prev = msg ? msg.textContent : "";
    if (msg) msg.textContent = "Looking up your shows…";
    try {
      const parsed = parseNetflixCsv(String(reader.result || ""));
      const names = [...new Set(parsed.rows.map(r => r.showName).filter(Boolean))];
      setLookupProgress(0, names.length || 1, names.length ? `Looking up 0 of ${names.length}` : "Looking up your shows…");
      const cat = await catalogForImport(parsed.rows, (done, total) => {
        const line = `Looking up ${done} of ${total}`;
        if (msg) msg.textContent = line;
        setLookupProgress(done, total, line);
      });
      setLookupProgress(1, 1);
      const guesses = guessFromRows(parsed.rows, cat);
      hide("importsheet");
      show("reviewsheet");
      renderReview(guesses);
    } finally {
      if (msg && prev) msg.textContent = prev;
    }
  };
  reader.readAsText(file);
}

function needsTmdbHydrate(show) {
  const idOk = tmdbNumericId(show && show.id);
  const isMov = mediaType(show) === "movie";
  if (!idOk) return true;
  if (!(show.poster || show.poster_path)) return true;
  if (show.genreIds == null) return true;
  if (!Array.isArray(show.providers)) return true;
  if (isMov) return false;
  if (!(show.seasons && show.seasons.length)) return true;
  if (show.tmdbStatus == null && show.ended == null) return true;
  return false;
}

function mergeHydrated(existing, fresh) {
  return {
    ...fresh,
    status: existing.status,
    progress: existing.progress,
    addedAt: existing.addedAt,
    service: existing.service || (fresh.providers && fresh.providers[0] && fresh.providers[0].id) || "",
    source: existing.source,
    estimated: existing.estimated,
    updatedAt: existing.updatedAt,
    isMovie: existing.isMovie,
    lookupError: false,
    genreIds: fresh.genreIds != null ? fresh.genreIds : existing.genreIds,
    genres: (fresh.genres && fresh.genres.length) ? fresh.genres : existing.genres,
    runtime: fresh.runtime || existing.runtime,
    media: fresh.media || existing.media,
    isMovie: fresh.isMovie || existing.isMovie
  };
}

async function resolveShowFromTmdb(show) {
  // Light details are enough to leave "Looking up episodes": season lists
  // already include episode_count. Episode names are only fetched when import
  // asks for a specific season. Movies use one /movie/:id call with providers.
  const media = mediaType(show);
  if (tmdbNumericId(show.id)) {
    return catalog.details(show.id, { light: true, media });
  }
  const q = (parseTitle(show.name).showName || show.name || "").trim();
  if (!q) return null;
  const hit = await catalog.lookupTitle(q, { media });
  if (!hit) return null;
  return catalog.details(hit.id, { light: true, media });
}

function patchShowInState(previousId, show) {
  const prev = getShow(state, previousId);
  const incoming = prev ? { ...prev, ...show, id: show.id || prev.id } : show;
  state = upsertShow(state, incoming);
  if (openShowId && (String(openShowId) === String(previousId) || String(openShowId) === String(incoming.id))) {
    openShowId = (getShow(state, incoming.id) || incoming).id;
  }
}

function applyProgressRules(show) {
  const ev = evaluateProgress(show, show.progress);
  if (show.status === "finished" && ev.status === "watching" && !show.isMovie) {
    return { ...show, status: "watching" };
  }
  return show;
}

let hydrateRun = 0;
async function hydrateListed() {
  const run = ++hydrateRun;
  const rows = (state.shows || []).slice();
  if (!rows.length) return;

  // Demote false "finished" flags immediately so Watching isn't empty
  // while lookups are still running.
  let demoted = false;
  const demote = rows.map(s => {
    const next = applyProgressRules(s);
    if (next.status !== s.status) demoted = true;
    return next;
  });
  if (demoted) {
    state = { ...state, shows: demote };
    persist();
    render();
  }

  if (catalog.mock) return;
  const jobs = (state.shows || []).filter(s => needsTmdbHydrate(s));
  if (!jobs.length) return;

  const total = jobs.length;
  setLookupProgress(0, total, `Looking up 0 of ${total}`);
  await mapPool(jobs, 3, async s => {
    if (run !== hydrateRun) return;
    let show = s;
    try {
      const fresh = await resolveShowFromTmdb(s);
      if (fresh) show = mergeHydrated(s, fresh);
      else show = { ...s, lookupError: true };
    } catch {
      show = { ...s, lookupError: true };
    }
    show = applyProgressRules(show);
    if (run !== hydrateRun) return;
    patchShowInState(s.id, show);
    persist();
    render();
    if (openShowId && (String(openShowId) === String(s.id) || String(openShowId) === String(show.id))) {
      openShowId = show.id;
      renderDetail(show);
    }
  }, (done, tot) => {
    if (run === hydrateRun) setLookupProgress(done, tot, `Looking up ${done} of ${tot}`);
  });
  if (run === hydrateRun) setLookupProgress(total, total);
}

async function retryLookup(id) {
  const s = getShow(state, id);
  if (!s) return;
  const waiting = { ...s, lookupError: false };
  patchShowInState(s.id, waiting);
  render();
  toast("Looking up this show…");
  let show = waiting;
  try {
    const fresh = await resolveShowFromTmdb(s);
    if (fresh) show = applyProgressRules(mergeHydrated(s, fresh));
    else show = { ...s, lookupError: true };
  } catch {
    show = { ...s, lookupError: true };
  }
  patchShowInState(s.id, show);
  persist();
  render();
  if (openShowId && (String(openShowId) === String(s.id) || String(openShowId) === String(show.id))) {
    openShowId = show.id;
    renderDetail(show);
  }
  toast(show.lookupError ? "Still couldn't look that up — try again" : "Show details updated");
}


function onMainClick(e) {
  const act = e.target.closest("[data-act]");
  if (act) {
    e.preventDefault();
    e.stopPropagation();
    const id = act.dataset.id;
    if (act.dataset.act === "retry-lookup") {
      retryLookup(id);
      return;
    }
    if (act.dataset.act === "watched-movie") {
      state = setStatus(state, id, "finished", null);
      persist();
      render();
      if (openShowId && String(openShowId) === String(id) && getShow(state, id)) renderDetail(getShow(state, id));
      toast("Marked watched");
      return;
    }
    if (act.dataset.act === "watched") {
      const res = markWatchedNext(state, id);
      state = res.state;
      persist();
      render();
      if (openShowId && String(openShowId) === String(id) && getShow(state, id)) renderDetail(getShow(state, id));
      toast(res.finished ? "That's the last episode — moved to Finished" : "Marked watched");
      return;
    }
    if (act.dataset.act === "start") {
      state = setStatus(state, id, "watching", null);
      persist();
      view = "watching";
      render();
      toast("Moved to Watching");
      return;
    }
    if (act.dataset.act === "status") {
      addToList(id, act.dataset.status);
      if (openShowId) {
        const s = getShow(state, id);
        if (s) renderDetail(s);
      }
      return;
    }
    if (act.dataset.act === "remove") {
      state = removeShow(state, id);
      persist();
      hide("detailsheet");
      openShowId = null;
      render();
      toast("Removed");
      return;
    }
  }
  const open = e.target.closest("[data-open]");
  if (open) {
    e.preventDefault();
    openShow(open.dataset.open);
  }
}

function wire() {
  document.querySelectorAll(".tab").forEach(t => t.onclick = () => {
    view = t.dataset.v;
    render();
    if (view === "ideas") refreshLiveIdeas();
  });
  $("servicepills").addEventListener("click", e => {
    const p = e.target.closest("[data-svc]");
    if (!p) return;
    ideaService = p.dataset.svc;
    render();
    refreshLiveIdeas();
  });
  $("main").addEventListener("click", onMainClick);
  $("detailsheet").addEventListener("click", onMainClick);
  $("searchlist").addEventListener("click", onMainClick);
  const listq = $("listq");
  if (listq) {
    listq.addEventListener("input", () => {
      listQuery = listq.value;
      render();
    });
    listq.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        listQuery = "";
        listq.value = "";
        render();
      }
    });
  }
  const listqclear = $("listqclear");
  if (listqclear) {
    listqclear.addEventListener("click", () => {
      listQuery = "";
      if (listq) listq.value = "";
      render();
      if (listq) listq.focus();
    });
  }
  const typepills = $("typepills");
  if (typepills) {
    typepills.addEventListener("click", e => {
      const b = e.target.closest("[data-type]");
      if (!b) return;
      listType = b.dataset.type || "all";
      render();
    });
  }
  const ideatypes = $("ideatypepills");
  if (ideatypes) {
    ideatypes.addEventListener("click", e => {
      const b = e.target.closest("[data-ideatype]");
      if (!b) return;
      ideaType = b.dataset.ideatype || "all";
      render();
    });
  }
  const ideagenre = $("ideagenreselect");
  if (ideagenre) {
    const pickIdea = () => { ideaGenre = ideagenre.value || ""; render(); };
    ideagenre.addEventListener("change", pickIdea);
    ideagenre.addEventListener("input", pickIdea);
  }
  const genreselect = $("genreselect");
  if (genreselect) {
    const pick = () => {
      listGenres = genreselect.value ? [genreselect.value] : [];
      render();
    };
    genreselect.addEventListener("change", pick);
    genreselect.addEventListener("input", pick);
  }
  $("aSearch").onclick = () => { show("searchsheet"); setTimeout(() => $("q").focus(), 50); };
  $("searchclose").onclick = () => hide("searchsheet");
  $("qgo").onclick = searchShows;
  $("q").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); searchShows(); } });
  $("aImport").onclick = () => show("importsheet");
  $("pickcsv").onclick = () => $("csvfile").click();
  $("csvfile").addEventListener("change", e => handleFile(e.target.files && e.target.files[0]));
  $("importclose").onclick = () => hide("importsheet");
  $("gear").onclick = () => {
    $("setsub").textContent = forcedMock
      ? "Your list is saved on this device. This preview is using sample shows."
      : config.hasKey
        ? "Your list is saved on this device. Live search is on."
        : "Your list is saved on this device. Show search is coming online soon.";
    renderBackupBox();
    show("settingsheet");
  };
  $("setclose").onclick = () => hide("settingsheet");
  $("checkupdates").onclick = checkForUpdates;
  $("setimport").onclick = () => { hide("settingsheet"); show("importsheet"); };
  $("setdemo").onclick = async () => {
    state = loadState(demoState());
    persist();
    hide("settingsheet");
    view = "watching";
    render();
    toast("Sample list loaded");
    hydrateListed();
  };
  $("setreset").onclick = () => {
    state = clearShows(state);
    persist();
    hide("settingsheet");
    render();
    toast("List cleared");
  };
  setupUpdates();
}

let swReg = null;
let reloading = false;

function showUpdateBanner(worker) {
  const ban = $("updatebanner");
  if (!ban || !worker) return;
  ban.classList.remove("hidden");
  ban.onclick = () => {
    ban.textContent = "Updating…";
    worker.postMessage({ type: "SKIP_WAITING" });
  };
}

function watchInstalling(worker) {
  if (!worker) return;
  worker.addEventListener("statechange", () => {
    // "installed" with an existing controller means a new version is waiting.
    if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner(worker);
  });
}

function setupUpdates() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    // Your list lives in this app's storage; reloading keeps it.
    location.reload();
  });
  navigator.serviceWorker.register("./sw.js").then(reg => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);
    reg.addEventListener("updatefound", () => watchInstalling(reg.installing));
    // Check again when the app comes back to the front.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
  }).catch(() => {});
}

async function checkForUpdates() {
  const btn = $("checkupdates");
  const msg = $("updatemsg");
  if (!("serviceWorker" in navigator) || !swReg) { if (msg) msg.textContent = "Updates can't be checked in this browser."; return; }
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = "Checking…";
  try {
    await swReg.update();
    await new Promise(r => setTimeout(r, 1500));
    const waiting = swReg.waiting || (swReg.installing && await new Promise(res => {
      const w = swReg.installing;
      w.addEventListener("statechange", () => { if (w.state === "installed" || w.state === "redundant") res(swReg.waiting); });
      setTimeout(() => res(swReg.waiting), 8000);
    }));
    if (waiting) {
      showUpdateBanner(waiting);
      if (msg) msg.textContent = "An update is ready. Tap the yellow bar at the top to refresh — your lists stay put.";
    } else if (msg) {
      msg.textContent = "You're on the latest version.";
    }
  } catch (e) {
    if (msg) msg.textContent = "Couldn't check right now. Try again in a minute.";
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderBackupBox() {
  const box = $("backupbox");
  if (!box) return;
  const code = makeBackupCode(deviceId(), syncKey());
  box.innerHTML = `
    <div class="datahead">Backup code</div>
    <p class="credit" style="text-align:left;margin-top:6px">Your list is kept in this app on this phone, with a backup copy online. <b>Deleting the Home Screen icon erases the copy in that app.</b> Save this code somewhere safe, like Notes. On a new install, enter it here to get your list back.</p>
    <div class="backupcode" id="backupcode" hidden>${esc(code)}</div>
    <div class="rowbtns">
      <button class="mini" id="showcode" type="button">Show code</button>
      <button class="mini" id="copycode" type="button">Copy code</button>
    </div>
    <label class="credit" for="restorecode" style="display:block;text-align:left;margin-top:12px">Have a code from another install?</label>
    <div class="restorerow">
      <input class="listq" id="restorecode" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="WN-…">
      <button class="mini" id="restorego" type="button">Restore</button>
    </div>
    <div class="credit" id="restoremsg" style="text-align:left"></div>`;
  $("showcode").onclick = () => {
    const el = $("backupcode");
    el.hidden = !el.hidden;
    $("showcode").textContent = el.hidden ? "Show code" : "Hide code";
  };
  $("copycode").onclick = async () => {
    try { await navigator.clipboard.writeText(code); toast("Backup code copied"); }
    catch (e) { $("backupcode").hidden = false; toast("Select the code and copy it"); }
  };
  $("restorego").onclick = () => restoreFromCode($("restorecode").value);
}

async function restoreFromCode(text) {
  const msg = $("restoremsg");
  const parsed = parseBackupCode(text);
  if (!parsed) { if (msg) msg.textContent = "That code doesn't look right. It starts with WN- and has 12 groups."; return false; }
  if (msg) msg.textContent = "Looking for that backup…";
  const relay = defaultRelayUrl();
  const probe = createSync({ relayUrl: relay, device: parsed.device, syncKey: parsed.key, load: () => state, save: () => {}, enabled: true });
  const remote = await probe.pull();
  if (!remote || !Array.isArray(remote.shows)) {
    if (msg) msg.textContent = "No backup was found for that code. Nothing was changed.";
    return false;
  }
  const before = (state.shows || []).length;
  const merged = mergeStates(state, remote);
  adoptBackupIds(parsed.device, parsed.key);
  sync = createSync({
    relayUrl: relay,
    device: parsed.device,
    syncKey: parsed.key,
    load: () => state,
    save: s => { state = writeStore(s); },
    enabled: true,
    onStatus: () => updateSyncLine()
  });
  state = writeStore(merged);
  sync.queuePush(state);
  const added = (state.shows || []).length - before;
  if (msg) msg.textContent = `Restored. ${state.shows.length} title${state.shows.length === 1 ? "" : "s"} on your lists${added > 0 ? ` (${added} brought back)` : ""}.`;
  render();
  hydrateListed().catch(() => {});
  return true;
}

function updateStatusBanner() {
  const ban = $("statusbanner");
  if (!ban) return;
  if (forcedMock) {
    ban.textContent = "Sample shows are on for this preview.";
    ban.classList.remove("hidden");
    return;
  }
  if (!config.hasKey) {
    ban.textContent = "Show search is coming online soon.";
    ban.classList.remove("hidden");
    return;
  }
  ban.textContent = "";
  ban.classList.add("hidden");
}

function setLookupProgress(done, total, message) {
  const ban = $("statusbanner");
  if (!ban) return;
  if (!total || done >= total) {
    updateStatusBanner();
    return;
  }
  ban.textContent = message || `Looking up ${done} of ${total}`;
  ban.classList.remove("hidden");
}

async function boot() {
  const relay = defaultRelayUrl();
  const apiBase = relay.replace(/\/+$/, "");
  try {
    const res = await fetch(apiBase + "/whatsnext/config", { cache: "no-store" });
    if (res.ok) config = await res.json();
    else config = { mock: false, hasKey: false };
  } catch (e) {
    config = { mock: false, hasKey: false };
  }
  // Sample catalog only when ?mock=1 is set. A missing relay or TMDB key
  // must not present sample titles as Len's real list.
  const useMock = forcedMock;
  if (useMock) config.mock = true;
  catalog = createCatalog({ mock: useMock, apiBase });
  updateStatusBanner();
  catalog.genreList().then(g => { genreLists = g || MERGED_GENRES; if (view !== "ideas") render(); }).catch(() => {});

  const device = deviceId();
  sync = createSync({
    relayUrl: relay,
    device,
    syncKey: syncKey(),
    load: () => state,
    save: s => { state = writeStore(s); },
    enabled: true,
    onStatus: () => updateSyncLine()
  });

  let rawStored = null;
  try { rawStored = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
  state = readStore();
  // If load collapsed title-key + TMDB-key copies, persist tombstones now so
  // a failed sync still stays clean and the next push can tidy the backup.
  const rawCount = rawStored && Array.isArray(rawStored.shows) ? rawStored.shows.length : 0;
  const rawStones = rawStored && Array.isArray(rawStored.tombstones) ? rawStored.tombstones.length : 0;
  if (rawCount > (state.shows || []).length) {
    // Keep the untouched copy before anything shrinks the list, so a bad load
    // can always be undone. Never overwrite a fuller rescue copy.
    try {
      const prev = JSON.parse(localStorage.getItem(RESCUE_KEY) || "null");
      const prevCount = prev && Array.isArray(prev.shows) ? prev.shows.length : 0;
      if (rawCount >= prevCount) localStorage.setItem(RESCUE_KEY, JSON.stringify(rawStored));
    } catch (e) { /* storage full; skip */ }
  }
  if (rawCount && !(state.shows || []).length) {
    // Loading turned a non-empty saved list into nothing: do not write over it.
  } else if (rawCount > (state.shows || []).length || (state.tombstones || []).length > rawStones) {
    persist();
  }
  if (wantDemo && !(state.shows || []).length) {
    state = loadState(demoState());
    persist();
  }
  try {
    state = await sync.open(mergeStates) || state;
  } catch (e) { /* stay local */ }

  wire();
  render();
  document.body.dataset.ready = "1";
  hydrateListed().catch(() => {}).finally(() => {
    if (view === "ideas") refreshLiveIdeas();
  });
}

boot();

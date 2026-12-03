import { SERVICES, splitProviders } from "./providers.js";
import { nextEpisode, upNextLine, formatSE, episodeName, evaluateProgress } from "./progress.js";
import { demoState } from "./mock-data.js";
import {
  STORAGE_KEY, emptyState, loadState, readStore, writeStore, deviceId,
  listShows, getShow, upsertShow, removeShow, clearShows, setStatus, markWatchedNext, mergeStates, syncKey
} from "./store.js";
import { parseNetflixCsv, guessFromRows, parseTitle, normalizeName } from "./csv.js";
import { ideasForService } from "./ideas.js";
import { createCatalog, tmdbImageUrl, mapPool } from "./catalog.js";
import { createSync, defaultRelayUrl } from "./sync.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

const params = new URLSearchParams(location.search);
const forcedMock = params.get("mock") === "1" || params.get("mock") === "true";
const wantDemo = params.get("demo") === "1";

let config = { mock: false, hasKey: false };
let catalog = createCatalog({ mock: false, apiBase: defaultRelayUrl().replace(/\/+$/, "") });
let state = emptyState();
let view = "watching";
let ideaService = "apple";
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
  if (view === "ideas") renderIdeas(main);
  else renderList(main, view);

  $("syncstat").textContent = "Saved on this device.";
}

function renderList(main, status) {
  const items = listShows(state, status);
  if (!items.length) {
    const copy = {
      watching: ["Nothing here yet", "Search for a show, or import your Netflix viewing activity."],
      want: ["No saved shows", "Add something you want to watch later."],
      finished: ["No finished shows yet", "When you finish a series, it will land here."]
    }[status];
    main.innerHTML = `<div class="empty"><b>${copy[0]}</b>${copy[1]}</div>`;
    return;
  }
  main.innerHTML = items.map(cardHTML).join("");
}

function cardHTML(show) {
  const next = nextEpisode(show);
  const up = show.status === "watching" ? upNextLine(show) : (show.status === "finished" ? "Finished" : "Not started yet");
  const watchingBtn = () => {
    if (next && next.failed) return `<button class="watchbtn" data-act="retry-lookup" data-id="${esc(show.id)}" type="button">Retry lookup</button>`;
    if (next && next.unknown) return `<button class="watchbtn" type="button" disabled>Looking up episodes</button>`;
    if (next && next.waiting) return `<button class="watchbtn" type="button" disabled>Caught up, waiting for new episodes</button>`;
    if (next) return `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button">Watched next ep</button>`;
    return `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button" disabled>You've finished this show</button>`;
  };
  const btn = show.status === "watching" ? watchingBtn() : "";
  const secondary = show.status === "want"
    ? `<div class="rowbtns"><button class="mini" data-act="start" data-id="${esc(show.id)}" type="button">Start watching</button></div>`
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

function renderIdeas(main) {
  const svc = SERVICES.find(s => s.id === ideaService);
  const catalogShows = catalog.mock ? catalog.allMock() : (renderIdeas._live || []);
  const ideas = ideasForService(ideaService, state, catalogShows, 12);
  if (!ideas.length) {
    main.innerHTML = `<div class="empty"><b>No ideas on ${esc(svc ? svc.name : "this service")} yet</b>Add a few shows you like, or search and save some titles, and suggestions will show up here.</div>`;
    return;
  }
  main.innerHTML = `<div class="grid">${ideas.map(({ show }) => `
    <button class="tile" data-open="${esc(show.id)}" type="button">
      <div class="art" style="background:${esc(show.posterColor || "#2a2a3d")}">${posterUrl(show) ? `<img src="${esc(posterUrl(show))}" alt="" referrerpolicy="no-referrer" decoding="async">` : ""}<span class="ph">${esc(monogram(show.name))}</span></div>
      <div class="info">
        <div class="name">${esc(show.name)}</div>
        <div class="meta">${esc(countsLine(show))}</div>
        ${logosHTML(show.providers, false)}
      </div>
    </button>`).join("")}</div>
    <div class="jw">Ideas use shows already on your lists, plus popular titles on ${esc(svc ? svc.name : "this service")}. Data from <a href="https://www.justwatch.com" target="_blank" rel="noopener">JustWatch</a>.</div>`;
}

async function refreshLiveIdeas() {
  if (catalog.mock) return;
  const ids = (state.shows || []).filter(s => s.status === "watching" || s.status === "want").map(s => s.id);
  try {
    renderIdeas._live = await catalog.recommendations(ids, ideaService);
    if (view === "ideas") render();
  } catch (e) { /* keep last */ }
}

function renderDetail(item) {
  const on = getShow(state, item.id);
  const status = on ? on.status : "";
  const next = nextEpisode(on || item);
  const panel = $("detailpanel");
  panel.innerHTML = `
    <div style="display:flex;gap:14px;align-items:flex-start">
      ${posterHTML(item)}
      <div style="flex:1;min-width:0">
        <h2>${esc(item.name)}</h2>
        <div class="sub">${esc(countsLine(item))}</div>
        ${logosHTML(item.providers, true)}
      </div>
    </div>
    <p class="sub" style="margin-top:12px;line-height:1.45">${esc(item.overview || "")}</p>
    ${on && on.status === "watching" ? `<div class="upnext" style="margin:8px 0">${esc(upNextLine(on))}</div>
      ${next ? `<button class="big" data-act="watched" data-id="${esc(item.id)}" type="button">Watched next ep</button>` : ""}` : ""}
    <div class="rowbtns" style="margin-top:10px">
      <button class="mini${status === "watching" ? " on" : ""}" data-act="status" data-status="watching" data-id="${esc(item.id)}" type="button">Watching</button>
      <button class="mini${status === "want" ? " on" : ""}" data-act="status" data-status="want" data-id="${esc(item.id)}" type="button">Want to Watch</button>
      <button class="mini${status === "finished" ? " on" : ""}" data-act="status" data-status="finished" data-id="${esc(item.id)}" type="button">Finished</button>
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
    const fresh = await catalog.details(id);
    show = show ? { ...fresh, status: show.status, progress: show.progress, addedAt: show.addedAt, service: show.service } : fresh;
    if (openShowId == null || String(openShowId) === String(id)) renderDetail(show);
  } catch (e) {
    if (!show) toast("Couldn't open that show");
  }
}

async function addToList(id, status) {
  let show = getShow(state, id);
  if (!show) {
    try { show = await catalog.details(id); }
    catch (e) { toast("Couldn't add that show"); return; }
  }
  const progress = status === "finished" ? finishProgress(show) : (show.progress || null);
  state = upsertShow(state, { ...show, status, progress, service: (show.providers && show.providers[0] && show.providers[0].id) || show.service || "" });
  persist();
  render();
  toast(status === "watching" ? "Added to Watching" : status === "want" ? "Added to Want to Watch" : "Marked finished");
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
  if (!q) { msg.textContent = "Type a show name."; box.innerHTML = ""; return; }
  msg.textContent = "Searching…";
  try {
    const hits = await catalog.search(q);
    msg.textContent = hits.length ? `${hits.length} show${hits.length === 1 ? "" : "s"}` : "No shows found.";
    box.innerHTML = hits.map(s => `
      <button class="result" data-open="${esc(s.id)}" type="button">
        ${posterHTML(s)}
        <div class="body">
          <div class="name">${esc(s.name)}</div>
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
    <div class="sub">We guessed these shows from your Netflix file. Uncheck anything you don't want, and fix a season or episode if the guess is off, then save.</div>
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
  panel.querySelectorAll("select[data-f]").forEach(sel => {
    sel.addEventListener("change", () => {
      const i = Number(sel.dataset.i);
      const g = pendingGuesses[i];
      if (!g) return;
      if (sel.dataset.f === "season") g.season = Number(sel.value) || null;
      if (sel.dataset.f === "episode") { g.episode = Number(sel.value) || null; g.estimated = false; }
      if (sel.dataset.f === "status") g.status = sel.value;
    });
  });
}

function guessHTML(g, i) {
  const se = g.season && g.episode ? formatSE(g.season, g.episode) : g.season ? "S" + g.season : (g.isMovie ? "Movie" : "Progress unknown");
  const label = g.status === "finished" ? "Finished" : (g.caughtUp ? "Caught up" : "Watching");
  const when = g.date ? g.date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : g.dateText;
  const poster = posterHTML(g.match || { name: g.showName, poster: null });
  const pick = g.isMovie ? "" : `
      <div class="importpick">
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
        id: "csv:" + normalizeName(g.showName).replace(/\s+/g, "-"),
        name: g.showName,
        year: "",
        overview: "Added from a Netflix viewing file.",
        poster: null,
        posterColor: "#2a2a3d",
        genres: [],
        providers: [{ id: "netflix", name: "Netflix", color: "#e50914", short: "N", tmdb: 8, logo: null }],
        seasons: [],
        seasonCount: g.season || 0,
        episodeCount: 0,
        ended: false
      };
    } else if (!catalog.mock && needsTmdbHydrate(show)) {
      try { show = await catalog.details(show.id, { seasons: g.season ? [g.season] : undefined }); } catch (e) { /* keep match */ }
    }
    const progress = g.season && g.episode ? { season: g.season, episode: g.episode } : null;
    const ev = g.isMovie ? { status: "finished" } : evaluateProgress(show, progress);
    const status = g.status === "finished" ? "finished" : ev.status;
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
  await mapPool(names, 3, async name => {
    const hit = await catalog.lookupTitle(name);
    if (!hit || seen.has(String(hit.id))) return;
    seen.add(String(hit.id));
    const seasons = [...new Set(rows
      .filter(r => normalizeName(r.showName) === normalizeName(name) || normalizeName(r.showName) === normalizeName(hit.name))
      .map(r => r.season)
      .filter(Boolean))];
    found.push(await catalog.details(hit.id, { seasons }));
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
  const numeric = /^\d+$/.test(String(show && show.id));
  if (!numeric) return true;
  if (!(show.poster || show.poster_path)) return true;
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
    lookupError: false
  };
}

async function resolveShowFromTmdb(show) {
  // Light details are enough to leave "Looking up episodes": season lists
  // already include episode_count. Episode names are only fetched when import
  // asks for a specific season.
  if (/^\d+$/.test(String(show.id))) {
    return catalog.details(show.id, { light: true });
  }
  const q = (parseTitle(show.name).showName || show.name || "").trim();
  if (!q) return null;
  const hit = await catalog.lookupTitle(q);
  if (!hit) return null;
  return catalog.details(hit.id, { light: true });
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
  const jobs = (state.shows || []).filter(s => !s.isMovie && needsTmdbHydrate(s));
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
    show("settingsheet");
  };
  $("setclose").onclick = () => hide("settingsheet");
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
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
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

  const device = deviceId();
  sync = createSync({
    relayUrl: relay,
    device,
    syncKey: syncKey(),
    load: () => state,
    save: s => { state = writeStore(s); },
    enabled: true
  });

  let rawStored = null;
  try { rawStored = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
  state = readStore();
  // If load collapsed title-key + TMDB-key copies, persist tombstones now so
  // a failed sync still stays clean and the next push can tidy the backup.
  const rawCount = rawStored && Array.isArray(rawStored.shows) ? rawStored.shows.length : 0;
  const rawStones = rawStored && Array.isArray(rawStored.tombstones) ? rawStored.tombstones.length : 0;
  if (rawCount > (state.shows || []).length || (state.tombstones || []).length > rawStones) {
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

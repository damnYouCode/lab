import { SERVICES, splitProviders } from "./providers.js";
import { nextEpisode, upNextLine, formatSE, episodeName } from "./progress.js";
import { demoState } from "./mock-data.js";
import {
  STORAGE_KEY, emptyState, loadState, readStore, writeStore, deviceId,
  listShows, getShow, upsertShow, removeShow, setStatus, markWatchedNext, mergeStates, syncKey
} from "./store.js";
import { parseNetflixCsv, guessFromRows } from "./csv.js";
import { ideasForService } from "./ideas.js";
import { createCatalog } from "./catalog.js";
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
  return `<div class="${cls}" style="background:${esc(color)}">${src ? `<img src="${esc(src)}" alt="">` : ""}<span class="ph" aria-hidden="true">${letter}</span></div>`;
}
function posterUrl(show) {
  if (!show) return "";
  if (show.poster && show.poster.startsWith("http")) return show.poster;
  if (show.poster && show.poster.startsWith("/")) return "https://image.tmdb.org/t/p/w185" + show.poster;
  return "";
}
function logosHTML(providers, withCredit) {
  const { primary, also } = splitProviders(providers || []);
  if (!primary.length && !also.length) return "";
  const logos = primary.map(p => {
    if (p.logo) {
      const src = p.logo.startsWith("http") ? p.logo : "https://image.tmdb.org/t/p/w45" + p.logo;
      return `<span class="logo" title="${esc(p.name)}"><img src="${esc(src)}" alt="${esc(p.name)}"></span>`;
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
  const btn = show.status === "watching"
    ? (next
      ? `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button">Watched next ep</button>`
      : `<button class="watchbtn" data-act="watched" data-id="${esc(show.id)}" type="button" disabled>You've finished this show</button>`)
    : "";
  const secondary = show.status === "want"
    ? `<div class="rowbtns"><button class="mini" data-act="start" data-id="${esc(show.id)}" type="button">Start watching</button></div>`
    : "";
  return `<article class="card" data-open="${esc(show.id)}">
    ${posterHTML(show)}
    <div class="body">
      <div class="name">${esc(show.name)}</div>
      <div class="meta">${esc(countsLine(show))}</div>
      <div class="upnext${next ? "" : " done"}">${esc(up)}</div>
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
      <div class="art" style="background:${esc(show.posterColor || "#2a2a3d")}">${posterUrl(show) ? `<img src="${esc(posterUrl(show))}" alt="">` : ""}<span class="ph">${esc(monogram(show.name))}</span></div>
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
    <div class="sub">We guessed these shows from your Netflix file. Uncheck anything you don't want, then save.</div>
    <div class="reviewlist" id="guesslist">${guesses.map((g, i) => guessHTML(g, i)).join("")}</div>
    <div class="reviewacts">
      <button class="big" id="reviewsave" type="button" style="margin-top:0">Save to my lists</button>
      <button class="ghost" id="reviewclose" type="button">Cancel</button>
    </div>
  `;
  $("reviewsave").onclick = saveImport;
  $("reviewclose").onclick = () => hide("reviewsheet");
}

function guessHTML(g, i) {
  const se = g.season && g.episode ? formatSE(g.season, g.episode) : g.season ? "S" + g.season : (g.isMovie ? "Movie" : "Progress unknown");
  const match = g.match ? countsLine(g.match) : "Not in the sample catalog — we'll add the name anyway";
  const label = g.status === "finished" ? "Finished" : "Watching";
  const when = g.date ? g.date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : g.dateText;
  return `<label class="guess">
    <input class="sel" type="checkbox" data-i="${i}" ${g.included ? "checked" : ""}>
    <div style="flex:1;min-width:0">
      <h3>${esc(g.showName)}</h3>
      <div class="meta">${esc(label)} · ${esc(se)}${g.episodeName ? " · " + esc(g.episodeName) : ""} · ${esc(g.plays)} play${g.plays === 1 ? "" : "s"} · last ${esc(when)}</div>
      <div class="sub">${esc(match)}</div>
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
        id: "csv:" + g.showName.toLowerCase().replace(/\s+/g, "-"),
        name: g.showName,
        year: "",
        overview: "Added from a Netflix viewing file.",
        poster: null,
        posterColor: "#2a2a3d",
        genres: [],
        providers: [{ id: "netflix", name: "Netflix", color: "#e50914", short: "N", tmdb: 8, logo: null }],
        seasons: [],
        seasonCount: g.season || 0,
        episodeCount: 0
      };
    } else {
      try { show = await catalog.details(show.id); } catch (e) { /* keep match */ }
    }
    const progress = g.season && g.episode ? { season: g.season, episode: g.episode } : null;
    state = upsertShow(state, {
      ...show,
      status: g.status,
      progress,
      service: "netflix"
    });
    added++;
  }
  persist();
  hide("reviewsheet");
  view = "watching";
  render();
  toast(added ? `Saved ${added} show${added === 1 ? "" : "s"}` : "Nothing was saved");
}

function handleFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseNetflixCsv(String(reader.result || ""));
    const catalogShows = catalog.mock ? catalog.allMock() : (state.shows || []);
    // In mock mode, match against the sample catalog. Live mode still matches known shows; unmatched names are kept.
    const guesses = guessFromRows(parsed.rows, catalog.mock ? catalog.allMock() : catalogShows.concat(catalog.allMock ? catalog.allMock() : []));
    hide("importsheet");
    show("reviewsheet");
    renderReview(guesses);
  };
  reader.readAsText(file);
}

function onMainClick(e) {
  const act = e.target.closest("[data-act]");
  if (act) {
    e.preventDefault();
    e.stopPropagation();
    const id = act.dataset.id;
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

async function hydrateListed() {
  if (catalog.mock) return;
  const rows = state.shows || [];
  if (!rows.length) return;
  let changed = false;
  const next = [];
  for (const s of rows) {
    if (!/^\d+$/.test(String(s.id))) { next.push(s); continue; }
    try {
      const fresh = await catalog.details(s.id, { light: true });
      next.push({
        ...fresh,
        status: s.status,
        progress: s.progress,
        addedAt: s.addedAt,
        service: s.service || (fresh.providers && fresh.providers[0] && fresh.providers[0].id) || "",
        updatedAt: s.updatedAt
      });
      changed = true;
    } catch {
      next.push(s);
    }
  }
  if (changed) {
    state = { ...state, shows: next };
    persist();
    render();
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
    await hydrateListed();
  };
  $("setreset").onclick = () => {
    state = emptyState();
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

  state = readStore();
  if (wantDemo && !(state.shows || []).length) {
    state = loadState(demoState());
    persist();
  }
  try {
    state = await sync.open(mergeStates) || state;
  } catch (e) { /* stay local */ }

  wire();
  render();
  await hydrateListed();
  if (view === "ideas") refreshLiveIdeas();
  document.body.dataset.ready = "1";
}

boot();

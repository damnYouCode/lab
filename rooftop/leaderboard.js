// Dart Dodger leaderboard UI. Kids pick a silly name from lists and never type.
// Privacy approach: no typed names, no personal info, no device IDs.

import {
  ANIMALS,
  FOODS,
  SOUNDS,
  OFFLINE_MESSAGE,
  baseNameFromWords,
  canonicalizeWords,
  parseAssignedName,
  randomWords
} from './names.js';
import { getTop, memoryDb, submitScore } from './board.js';

const NAME_KEY = 'dartDodgerBoardName';
const WORDS_KEY = 'dartDodgerBoardWords';
const MOCK_KEY = 'dartDodgerMockScores';
const HI_KEY = 'rooftopFoamBest';

const SEED = [
  { name: 'Burping Llama Pickle', score: 2140, created_at: 1 },
  { name: 'Fart Puppy Nugget', score: 1980, created_at: 2 },
  { name: 'Giggle Unicorn Taco', score: 1760, created_at: 3 },
  { name: 'Boing Panda Waffle', score: 1650, created_at: 4 },
  { name: 'Splat Otter Donut', score: 1540, created_at: 5 },
  { name: 'Honk Dragon Pizza', score: 1420, created_at: 6 },
  { name: 'Wiggle Penguin Popcorn', score: 1310, created_at: 7 },
  { name: 'Zap Fox Cupcake', score: 1200, created_at: 8 },
  { name: 'Boop Bunny Pretzel', score: 1110, created_at: 9 },
  { name: 'Hiccup Frog Banana', score: 980, created_at: 10 },
  { name: 'Whirl Koala Cookie', score: 870, created_at: 11 },
  { name: 'Snore Sloth Pancake', score: 760, created_at: 12 },
  { name: 'Tickle Capybara Sushi', score: 650, created_at: 13 },
  { name: 'Kaboom Dino Churro', score: 540, created_at: 14 },
  { name: 'Splash Dolphin Sundae', score: 430, created_at: 15 }
];

function qs() {
  try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(); }
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
}

function loadName() {
  try {
    const name = localStorage.getItem(NAME_KEY);
    const parsed = name ? parseAssignedName(name) : null;
    return parsed ? parsed.name : '';
  } catch (e) { return ''; }
}
function saveName(name, words) {
  try {
    localStorage.setItem(NAME_KEY, name);
    if (words) localStorage.setItem(WORDS_KEY, JSON.stringify(words));
  } catch (e) { /* ignore */ }
}
function loadWords() {
  const fromStore = loadJson(WORDS_KEY, null);
  const canon = canonicalizeWords(fromStore || {});
  if (canon) return canon;
  const parsed = parseAssignedName(loadName());
  return parsed ? parsed.words : { sound: '', animal: '', food: '' };
}

function makeMockDb() {
  const saved = loadJson(MOCK_KEY, null);
  const db = memoryDb(saved && Array.isArray(saved) && saved.length ? saved : SEED);
  const wrap = (fn) => async (...args) => {
    const out = await fn.apply(db, args);
    saveJson(MOCK_KEY, db.snapshot());
    return out;
  };
  return {
    kind: 'memory',
    getByName: wrap(db.getByName),
    listByBase: wrap(db.listByBase),
    listTop: wrap(db.listTop),
    insert: wrap(db.insert),
    updateIfHigher: wrap(db.updateIfHigher),
    deleteById: wrap(db.deleteById),
    listAll: wrap(db.listAll)
  };
}

function configFromPage() {
  const q = qs();
  const preset = window.DART_DODGER_SCORES || {};
  const mockParam = q.get('mock');
  const api = q.get('api') || preset.url || '';
  let mock;
  if (mockParam === '0' || mockParam === 'false') mock = false;
  else if (mockParam === '1' || mockParam === 'true') mock = true;
  else if (typeof preset.mock === 'boolean') mock = preset.mock;
  else mock = !api;
  return { mock, api: api.replace(/\/+$/, '') };
}

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function chipRow(label, list, key) {
  const chips = list.map((item) => (
    `<button type="button" class="dd-chip" data-k="${key}" data-word="${item.word}" aria-pressed="false">` +
    `${item.emoji} ${item.word}</button>`
  )).join('');
  return `<div class="dd-row"><div class="dd-row-label">${label}</div><div class="dd-chips" data-row="${key}">${chips}</div></div>`;
}

const UI = {
  root: null,
  btn: null,
  cfg: null,
  mockDb: null,
  pendingScore: null,
  pendingWon: false,
  picks: { sound: '', animal: '', food: '' },
  screen: 'list',
  lastResult: null,
  lastError: '',
  lastTop: []
};

function isOpen() { return !!(UI.root && UI.root.classList.contains('open')); }

function showBtn(show) {
  if (UI.btn) UI.btn.classList.toggle('hide', !show);
}

function renderPicks() {
  if (!UI.root) return;
  UI.root.querySelectorAll('.dd-chip').forEach((c) => {
    const on = UI.picks[c.dataset.k] === c.dataset.word;
    c.classList.toggle('on', on);
    c.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const preview = baseNameFromWords(UI.picks);
  const prev = UI.root.querySelector('.dd-preview');
  if (prev) prev.textContent = preview || 'Pick one from each row';
  const submit = UI.root.querySelector('[data-act="submit-pick"]');
  if (submit) submit.disabled = !preview;
}

function endCopy(score, best, newBest) {
  const bestLine = newBest ? `New best! ${best}` : `Your best on this device: ${best}`;
  return { score, bestLine };
}

function listHtml(scores, mine) {
  if (!scores || !scores.length) {
    return `<div class="dd-empty">No scores yet. Yours could be the first!</div>`;
  }
  return `<ol class="dd-list">${scores.map((r) => `
    <li class="${r.name === mine ? 'me' : ''}">
      <span class="dd-rank">${r.rank}</span>
      <span class="dd-name">${r.name}${r.name === mine ? '  (you)' : ''}</span>
      <span class="dd-pts">${r.score}</span>
    </li>`).join('')}</ol>`;
}

function paint() {
  if (!UI.root) return;
  const mine = loadName();
  const score = UI.pendingScore;
  const hiStored = (() => { try { return parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0; } catch (e) { return 0; } })();
  const g = window.Rooftop && window.Rooftop.G;
  const newBest = (g && (g.state === 'over' || g.state === 'win'))
    ? !!g.newBest
    : !!(score != null && score > hiStored);
  const hi = Math.max(hiStored, score || 0);
  UI.root.querySelectorAll('.dd-screen').forEach((s) => s.classList.toggle('show', s.dataset.screen === UI.screen));

  const title = UI.root.querySelector('.dd-title');
  const sub = UI.root.querySelector('.dd-sub');
  const back = UI.root.querySelector('.dd-back');
  back.style.visibility = UI.screen === 'list' && score == null ? 'hidden' : 'visible';

  if (UI.screen === 'list') {
    title.textContent = 'Top scores';
    sub.textContent = 'One global list of the best runs. Names are silly and made from three taps — nobody types.';
    UI.root.querySelector('[data-slot="list"]').innerHTML = UI.lastError
      ? `<div class="dd-offline">${UI.lastError}</div>`
      : listHtml(UI.lastTop, mine);
  }
  if (UI.screen === 'end') {
    title.textContent = UI.pendingWon ? 'You made it!' : 'Splat! Tagged out!';
    sub.textContent = '';
    UI.root.querySelector('[data-slot="end-score"]').textContent = `Score ${score == null ? 0 : score}`;
    UI.root.querySelector('[data-slot="end-best"]').textContent = newBest ? `New best! ${hi}` : `Your best on this device: ${hi}`;
    const saved = UI.root.querySelector('[data-act="save"]');
    saved.textContent = mine ? `Save as ${mine}` : 'Save my score';
    const change = UI.root.querySelector('[data-act="change"]');
    change.hidden = !mine;
    change.textContent = 'Pick a different name';
  }
  if (UI.screen === 'pick') {
    title.textContent = 'Make a silly name';
    sub.textContent = 'Tap a sound, an animal, and a food. You never type a name, and we do not ask for personal info.';
    renderPicks();
    const keep = UI.root.querySelector('[data-act="keep"]');
    if (keep) {
      keep.hidden = !mine;
      keep.textContent = mine ? `Keep ${mine}` : '';
    }
  }
  if (UI.screen === 'done') {
    const r = UI.lastResult || {};
    title.textContent = 'Saved!';
    let msg = `You are on the list as ${r.name}.`;
    if (r.claimed && r.name && r.name !== baseNameFromWords(UI.picks)) {
      msg = `Someone already had ${baseNameFromWords(UI.picks)}, so you are ${r.name}.`;
    }
    if (r.rank) msg += ` Rank ${r.rank}.`;
    if (r.best && r.score != null && r.best > r.score) msg += ` Your best with this name is still ${r.best}.`;
    sub.textContent = msg;
    UI.root.querySelector('[data-slot="done-list"]').innerHTML = listHtml(UI.lastTop, r.name || mine);
  }
  void endCopy;
}

async function withBoard(fn) {
  UI.lastError = '';
  try {
    return await fn();
  } catch (err) {
    UI.lastError = OFFLINE_MESSAGE;
    return null;
  }
}

async function fetchTop() {
  if (UI.cfg.mock) {
    UI.lastTop = await getTop(UI.mockDb);
    UI.lastError = '';
    return UI.lastTop;
  }
  const res = await withBoard(async () => {
    const r = await fetch(UI.cfg.api + '/scores', { method: 'GET', headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('bad');
    return r.json();
  });
  if (!res || !res.ok) {
    UI.lastTop = [];
    if (!UI.lastError) UI.lastError = OFFLINE_MESSAGE;
    return null;
  }
  UI.lastTop = res.scores || [];
  return UI.lastTop;
}

async function postScore(payload) {
  if (UI.cfg.mock) {
    const result = await submitScore(UI.mockDb, payload);
    if (!result.ok) return result;
    const top = await getTop(UI.mockDb);
    return { ...result, scores: top, rank: (top.find((x) => x.name === result.name) || {}).rank || null };
  }
  const res = await withBoard(async () => {
    const r = await fetch(UI.cfg.api + '/scores', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await r.json().catch(() => null);
    if (!data) throw new Error('bad');
    return data;
  });
  if (!res) return { ok: false, error: OFFLINE_MESSAGE };
  return res;
}

function openScreen(screen) {
  UI.screen = screen;
  UI.root.classList.add('open');
  showBtn(false);
  paint();
}

function closeBoard() {
  UI.root.classList.remove('open');
  UI.pendingScore = null;
  UI.pendingWon = false;
  UI.lastResult = null;
  UI.lastError = '';
  const G = window.Rooftop && window.Rooftop.G;
  showBtn(!G || G.state === 'title');
}

async function openList() {
  openScreen('list');
  await fetchTop();
  paint();
}

async function finishSubmit(payload) {
  const result = await postScore(payload);
  if (!result || !result.ok) {
    UI.lastError = (result && result.error) || OFFLINE_MESSAGE;
    openScreen('list');
    paint();
    return;
  }
  UI.lastResult = result;
  UI.lastTop = result.scores || UI.lastTop;
  if (result.name) saveName(result.name, canonicalizeWords(payload.words || payload) || loadWords());
  openScreen('done');
}

function playAgain() {
  closeBoard();
  if (window.Rooftop && typeof window.Rooftop.newGame === 'function') window.Rooftop.newGame();
}

function bind() {
  UI.root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    const chip = e.target.closest('.dd-chip');
    if (chip) {
      UI.picks[chip.dataset.k] = chip.dataset.word;
      renderPicks();
      return;
    }
    if (!act) return;
    const kind = act.dataset.act;
    if (kind === 'close') closeBoard();
    if (kind === 'back') {
      if (UI.screen === 'pick' || UI.screen === 'list' || UI.screen === 'done') {
        if (UI.pendingScore != null && UI.screen !== 'end') openScreen('end');
        else closeBoard();
      } else closeBoard();
    }
    if (kind === 'play') playAgain();
    if (kind === 'list') openList();
    if (kind === 'save') {
      const mine = loadName();
      const words = loadWords();
      if (mine && canonicalizeWords(words)) {
        finishSubmit({ words, name: mine, score: UI.pendingScore || 0 });
      } else {
        UI.picks = loadWords();
        openScreen('pick');
      }
    }
    if (kind === 'change') {
      UI.picks = loadWords();
      openScreen('pick');
    }
    if (kind === 'keep') {
      const mine = loadName();
      const words = loadWords();
      finishSubmit({ words, name: mine, score: UI.pendingScore || 0 });
    }
    if (kind === 'surprise') {
      UI.picks = randomWords();
      renderPicks();
    }
    if (kind === 'submit-pick') {
      const words = canonicalizeWords(UI.picks);
      if (!words) return;
      const mine = loadName();
      const parsed = parseAssignedName(mine);
      const preferred = parsed && parsed.base === baseNameFromWords(words) ? mine : undefined;
      finishSubmit({ words, name: preferred, score: UI.pendingScore || 0 });
    }
  });
  UI.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  UI.root.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  document.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); closeBoard(); }
  });
  UI.btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    UI.pendingScore = null;
    openList();
  });
  UI.btn.addEventListener('pointerdown', (e) => e.stopPropagation());
}

function mount() {
  if (UI.root) return;
  UI.cfg = configFromPage();
  UI.mockDb = makeMockDb();
  UI.picks = loadWords();

  UI.btn = el(`<button type="button" id="dd-board-btn" class="hide">TOP SCORES</button>`);
  (document.getElementById('ui') || document.body).appendChild(UI.btn);

  UI.root = el(`<div id="dd-board" aria-modal="true" role="dialog" aria-labelledby="dd-title">
    <div class="dd-card">
      <div class="dd-head">
        <button type="button" class="dd-back" data-act="back" aria-label="Back">Back</button>
        <h2 class="dd-title" id="dd-title">Top scores</h2>
        <button type="button" class="dd-x" data-act="close" aria-label="Close">×</button>
      </div>
      <p class="dd-sub"></p>
      <div class="dd-body">
        <div class="dd-screen" data-screen="end">
          <div class="dd-score" data-slot="end-score"></div>
          <div class="dd-best" data-slot="end-best"></div>
          <p class="dd-note">Want to be on the global list? Pick a silly name from three lists. No typing, no personal info.</p>
          <div class="dd-actions">
            <button type="button" class="dd-btn gold" data-act="save">Save my score</button>
            <button type="button" class="dd-btn quiet" data-act="change">New name</button>
            <button type="button" class="dd-btn quiet" data-act="list">Top scores</button>
            <button type="button" class="dd-btn" data-act="play">Play again</button>
          </div>
        </div>
        <div class="dd-screen" data-screen="pick">
          <div class="dd-preview">Pick one from each row</div>
          ${chipRow('1. A silly sound or move', SOUNDS, 'sound')}
          ${chipRow('2. Your favorite animal', ANIMALS, 'animal')}
          ${chipRow('3. A funny food', FOODS, 'food')}
          <div class="dd-actions">
            <button type="button" class="dd-btn quiet" data-act="surprise">Surprise me</button>
            <button type="button" class="dd-btn quiet" data-act="keep" hidden>Keep my name</button>
            <button type="button" class="dd-btn gold" data-act="submit-pick" disabled>Save my score</button>
          </div>
        </div>
        <div class="dd-screen" data-screen="list">
          <div data-slot="list"></div>
        </div>
        <div class="dd-screen" data-screen="done">
          <div data-slot="done-list"></div>
          <div class="dd-actions">
            <button type="button" class="dd-btn" data-act="play">Play again</button>
            <button type="button" class="dd-btn quiet" data-act="close">Close</button>
          </div>
        </div>
      </div>
    </div>
  </div>`);
  document.body.appendChild(UI.root);
  bind();

  const G = window.Rooftop && window.Rooftop.G;
  showBtn(!G || G.state === 'title');

  const screen = qs().get('screen');
  if (screen === 'picker' || screen === 'pick') {
    UI.pendingScore = Number(qs().get('score') || 1230);
    openScreen('pick');
  } else if (screen === 'board' || screen === 'list') {
    openList();
  } else if (screen === 'end') {
    UI.pendingScore = Number(qs().get('score') || 1230);
    openScreen('end');
  }
}

const Board = {
  isOpen: isOpen,
  eventInBoard(e) {
    const t = e && e.target;
    if (!t || !t.closest) return false;
    return !!(t.closest('#dd-board') || t.closest('#dd-board-btn'));
  },
  consumeTap() {
    return isOpen() || false;
  },
  onGameEnd(G) {
    if (!G) return;
    UI.pendingScore = G.score;
    UI.pendingWon = G.state === 'win';
    // Let the splat / win card show briefly, then offer save + list.
    setTimeout(() => { if (window.Rooftop && window.Rooftop.G === G && (G.state === 'over' || G.state === 'win')) openScreen('end'); }, 700);
  },
  onState(G) {
    showBtn(!isOpen() && G && G.state === 'title');
  },
  openList,
  openPicker() { openScreen('pick'); },
  close: closeBoard,
  config() { return { ...UI.cfg }; }
};

window.DartDodgerBoard = Board;

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
else mount();

export { Board };

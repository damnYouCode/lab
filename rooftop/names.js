// Dart Dodger leaderboard names.
// Kids pick three words from these lists. They never type a name.
// Canonical order in the saved name: Sound + Animal + Food
//   e.g. "Burping Llama Pickle" or, if that is taken, "Burping Llama Pickle 7"
// Exact word lists can be swapped later; server and game must stay in sync.

export const MAX_SCORE = 25000;
export const TOP_N = 25;
export const MAX_SUFFIX = 9999;

export const ANIMALS = [
  { word: 'Llama', emoji: '🦙' },
  { word: 'Puppy', emoji: '🐶' },
  { word: 'Kitten', emoji: '🐱' },
  { word: 'Bunny', emoji: '🐰' },
  { word: 'Penguin', emoji: '🐧' },
  { word: 'Dino', emoji: '🦕' },
  { word: 'Unicorn', emoji: '🦄' },
  { word: 'Dragon', emoji: '🐉' },
  { word: 'Frog', emoji: '🐸' },
  { word: 'Owl', emoji: '🦉' },
  { word: 'Fox', emoji: '🦊' },
  { word: 'Bear', emoji: '🐻' },
  { word: 'Panda', emoji: '🐼' },
  { word: 'Turtle', emoji: '🐢' },
  { word: 'Dolphin', emoji: '🐬' },
  { word: 'Hamster', emoji: '🐹' },
  { word: 'Hedgehog', emoji: '🦔' },
  { word: 'Sloth', emoji: '🦥' },
  { word: 'Otter', emoji: '🦦' },
  { word: 'Moose', emoji: '🫎' },
  { word: 'Koala', emoji: '🐨' },
  { word: 'Chicken', emoji: '🐔' },
  { word: 'Goat', emoji: '🐐' },
  { word: 'Narwhal', emoji: '🐋' },
  { word: 'Capybara', emoji: '🐾' },
  { word: 'Platypus', emoji: '🦆' },
  { word: 'Raccoon', emoji: '🦝' },
  { word: 'Axolotl', emoji: '🧡' }
];

export const FOODS = [
  { word: 'Pickle', emoji: '🥒' },
  { word: 'Nugget', emoji: '🍗' },
  { word: 'Taco', emoji: '🌮' },
  { word: 'Pizza', emoji: '🍕' },
  { word: 'Waffle', emoji: '🧇' },
  { word: 'Donut', emoji: '🍩' },
  { word: 'Popcorn', emoji: '🍿' },
  { word: 'Pretzel', emoji: '🥨' },
  { word: 'Burrito', emoji: '🌯' },
  { word: 'Cupcake', emoji: '🧁' },
  { word: 'Banana', emoji: '🍌' },
  { word: 'Cookie', emoji: '🍪' },
  { word: 'Spaghetti', emoji: '🍝' },
  { word: 'Pancake', emoji: '🥞' },
  { word: 'Cheese', emoji: '🧀' },
  { word: 'Marshmallow', emoji: '☁️' },
  { word: 'Pudding', emoji: '🍮' },
  { word: 'Nachos', emoji: '🧀' },
  { word: 'Macaroni', emoji: '🍝' },
  { word: 'Sushi', emoji: '🍣' },
  { word: 'Bagel', emoji: '🥯' },
  { word: 'Muffin', emoji: '🧁' },
  { word: 'Applesauce', emoji: '🍎' },
  { word: 'Jellybean', emoji: '🍬' },
  { word: 'Churro', emoji: '🍩' },
  { word: 'Sundae', emoji: '🍨' },
  { word: 'Quesadilla', emoji: '🧀' },
  { word: 'Guacamole', emoji: '🥑' }
];

export const SOUNDS = [
  { word: 'Burping', emoji: '🫧' },
  { word: 'Fart', emoji: '💨' },
  { word: 'Boing', emoji: '🌀' },
  { word: 'Whoosh', emoji: '🌬️' },
  { word: 'Splat', emoji: '💥' },
  { word: 'Bonk', emoji: '🔔' },
  { word: 'Pop', emoji: '🎈' },
  { word: 'Fizz', emoji: '🥤' },
  { word: 'Honk', emoji: '📣' },
  { word: 'Sneeze', emoji: '🤧' },
  { word: 'Giggle', emoji: '🤭' },
  { word: 'Wiggle', emoji: '〰️' },
  { word: 'Tumble', emoji: '🤸' },
  { word: 'Bounce', emoji: '🏀' },
  { word: 'Zap', emoji: '⚡' },
  { word: 'Whirl', emoji: '🌪️' },
  { word: 'Chomp', emoji: '😬' },
  { word: 'Splash', emoji: '💦' },
  { word: 'Skip', emoji: '⏭️' },
  { word: 'Twirl', emoji: '💫' },
  { word: 'Kaboom', emoji: '💥' },
  { word: 'Snooze', emoji: '😴' },
  { word: 'Wobble', emoji: '🫠' },
  { word: 'Hop', emoji: '🆙' },
  { word: 'Boop', emoji: '👆' },
  { word: 'Hiccup', emoji: '😵' },
  { word: 'Snore', emoji: '💤' },
  { word: 'Tickle', emoji: '🪶' }
];

export const LISTS = {
  animal: ANIMALS,
  food: FOODS,
  sound: SOUNDS
};

const WORD_SET = {
  animal: new Set(ANIMALS.map((x) => x.word)),
  food: new Set(FOODS.map((x) => x.word)),
  sound: new Set(SOUNDS.map((x) => x.word))
};

function canonIn(listName, value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  for (const item of LISTS[listName]) {
    if (item.word.toLowerCase() === trimmed.toLowerCase()) return item.word;
  }
  return null;
}

export function lookup(listName, word) {
  const canon = canonIn(listName, word);
  if (!canon) return null;
  return LISTS[listName].find((x) => x.word === canon) || null;
}

export function canonicalizeWords(input) {
  const sound = canonIn('sound', input && input.sound);
  const animal = canonIn('animal', input && input.animal);
  const food = canonIn('food', input && input.food);
  if (!sound || !animal || !food) return null;
  return { sound, animal, food };
}

export function baseNameFromWords(words) {
  const canon = canonicalizeWords(words);
  if (!canon) return null;
  return `${canon.sound} ${canon.animal} ${canon.food}`;
}

export function parseAssignedName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim().replace(/\s+/g, ' ');
  const parts = trimmed.split(' ');
  if (parts.length === 3) {
    const words = canonicalizeWords({ sound: parts[0], animal: parts[1], food: parts[2] });
    if (!words) return null;
    return { words, base: baseNameFromWords(words), suffix: null, name: baseNameFromWords(words) };
  }
  if (parts.length === 4) {
    const n = parts[3];
    if (!/^[0-9]+$/.test(n)) return null;
    const suffix = Number(n);
    if (!Number.isInteger(suffix) || suffix < 2 || suffix > MAX_SUFFIX) return null;
    if (String(suffix) !== n) return null;
    const words = canonicalizeWords({ sound: parts[0], animal: parts[1], food: parts[2] });
    if (!words) return null;
    const base = baseNameFromWords(words);
    return { words, base, suffix, name: `${base} ${suffix}` };
  }
  return null;
}

export function isValidAssignedName(name) {
  return !!parseAssignedName(name);
}

export function formatNameTag(name) {
  const parsed = parseAssignedName(name);
  if (!parsed) return '';
  const item = lookup('sound', parsed.words.sound);
  const emoji = item && item.emoji ? item.emoji + ' ' : '';
  return emoji + parsed.name;
}

export function matchesPreferred(base, preferred) {
  const parsed = parseAssignedName(preferred);
  return !!(parsed && parsed.base === base);
}

export function nextCandidate(base, taken) {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; n <= MAX_SUFFIX; n++) {
    const c = `${base} ${n}`;
    if (!used.has(c)) return c;
  }
  return null;
}

export function parseScore(value) {
  if (typeof value === 'string' && value.trim() !== '' && /^-?\d+$/.test(value.trim())) {
    value = Number(value.trim());
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isFinite(value)) {
    return { ok: false, error: 'Score has to be a whole number.' };
  }
  if (value < 0) return { ok: false, error: 'Score cannot be negative.' };
  if (value > MAX_SCORE) return { ok: false, error: 'That score is too high to be real.' };
  return { ok: true, score: value };
}

export function randomWords() {
  const pick = (list) => list[Math.floor(Math.random() * list.length)].word;
  return { sound: pick(SOUNDS), animal: pick(ANIMALS), food: pick(FOODS) };
}

export function allowedOrigin(origin, extra = []) {
  if (!origin) return null;
  const allow = new Set([
    'https://damnyoucode.github.io',
    'capacitor://localhost',
    'ionic://localhost',
    'https://localhost',
    'http://localhost',
    'http://127.0.0.1',
    ...extra
  ]);
  if (allow.has(origin)) return origin;
  // Local preview servers use an arbitrary port.
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (/^https:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

export const OFFLINE_MESSAGE = "Can't reach scores right now. Try again in a bit — your game still works!";

export const NAME_SCHEME = {
  order: ['sound', 'animal', 'food'],
  example: 'Burping Llama Pickle',
  privacy: 'Kids pick from lists and never type a name. No personal info is collected.'
};

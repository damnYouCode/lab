// Shared leaderboard rules used by the Cloudflare Worker and the local mock.
// No IPs, no device IDs, no logging of request metadata.

import {
  MAX_SCORE,
  TOP_N,
  baseNameFromWords,
  canonicalizeWords,
  matchesPreferred,
  nextCandidate,
  parseAssignedName,
  parseScore
} from './names.js';

export function memoryDb(seed = []) {
  let rows = seed.map((r, i) => ({
    id: r.id || i + 1,
    name: r.name,
    base_name: r.base_name || parseAssignedName(r.name).base,
    score: r.score,
    created_at: r.created_at || 1 + i
  }));
  let nextId = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;

  return {
    kind: 'memory',
    async getByName(name) {
      return rows.find((r) => r.name === name) || null;
    },
    async listByBase(base) {
      return rows.filter((r) => r.base_name === base).map((r) => r.name);
    },
    async listTop(n) {
      return rows
        .slice()
        .sort((a, b) => b.score - a.score || a.created_at - b.created_at)
        .slice(0, n)
        .map((r) => ({ name: r.name, score: r.score, created_at: r.created_at }));
    },
    async insert(name, base, score, at) {
      if (rows.some((r) => r.name === name)) {
        const err = new Error('UNIQUE');
        err.code = 'UNIQUE';
        throw err;
      }
      const row = { id: nextId++, name, base_name: base, score, created_at: at };
      rows.push(row);
      return row;
    },
    async updateIfHigher(id, score, at) {
      const row = rows.find((r) => r.id === id);
      if (!row) return null;
      if (score > row.score) {
        row.score = score;
        row.created_at = at;
      }
      return { ...row };
    },
    async deleteById(id) {
      const before = rows.length;
      rows = rows.filter((r) => r.id !== id);
      return before !== rows.length;
    },
    async listAll() {
      return rows.slice().sort((a, b) => b.score - a.score || a.created_at - b.created_at);
    },
    snapshot() {
      return rows.map((r) => ({ ...r }));
    },
    replaceAll(next) {
      rows = next.map((r) => ({ ...r }));
      nextId = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    }
  };
}

function isUniqueError(err) {
  if (!err) return false;
  if (err.code === 'UNIQUE') return true;
  const msg = String(err.message || err);
  return /unique|constraint/i.test(msg);
}

export function d1Db(d1) {
  return {
    kind: 'd1',
    async getByName(name) {
      return d1.prepare('SELECT id, name, base_name, score, created_at FROM scores WHERE name = ?')
        .bind(name)
        .first();
    },
    async listByBase(base) {
      const res = await d1.prepare('SELECT name FROM scores WHERE base_name = ?').bind(base).all();
      return (res.results || []).map((r) => r.name);
    },
    async listTop(n) {
      const res = await d1.prepare(
        'SELECT name, score, created_at FROM scores ORDER BY score DESC, created_at ASC LIMIT ?'
      ).bind(n).all();
      return res.results || [];
    },
    async insert(name, base, score, at) {
      try {
        const res = await d1.prepare(
          'INSERT INTO scores (name, base_name, score, created_at) VALUES (?, ?, ?, ?) RETURNING id, name, base_name, score, created_at'
        ).bind(name, base, score, at).first();
        return res;
      } catch (err) {
        if (isUniqueError(err)) {
          const e = new Error('UNIQUE');
          e.code = 'UNIQUE';
          throw e;
        }
        throw err;
      }
    },
    async updateIfHigher(id, score, at) {
      await d1.prepare(
        'UPDATE scores SET score = ?, created_at = ? WHERE id = ? AND score < ?'
      ).bind(score, at, id, score).run();
      return d1.prepare('SELECT id, name, base_name, score, created_at FROM scores WHERE id = ?')
        .bind(id)
        .first();
    },
    async deleteById(id) {
      const res = await d1.prepare('DELETE FROM scores WHERE id = ?').bind(id).run();
      return !!(res && res.meta && res.meta.changes > 0);
    },
    async listAll() {
      const res = await d1.prepare(
        'SELECT id, name, base_name, score, created_at FROM scores ORDER BY score DESC, created_at ASC'
      ).all();
      return res.results || [];
    }
  };
}

export async function getTop(db, limit = TOP_N) {
  const scores = await db.listTop(limit);
  return scores.map((r, i) => ({
    rank: i + 1,
    name: r.name,
    score: r.score
  }));
}

export async function submitScore(db, body) {
  const parsedScore = parseScore(body && body.score);
  if (!parsedScore.ok) return { ok: false, status: 400, error: parsedScore.error };

  let words = canonicalizeWords(body.words || body);
  let preferred = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/\s+/g, ' ') : null;

  if (!words && preferred) {
    const parsed = parseAssignedName(preferred);
    if (parsed) words = parsed.words;
  }
  if (!words) {
    return { ok: false, status: 400, error: 'Pick a sound, an animal, and a food from the list.' };
  }

  const base = baseNameFromWords(words);
  const now = Date.now();

  if (preferred && !matchesPreferred(base, preferred)) {
    return { ok: false, status: 400, error: 'That name does not match the words you picked.' };
  }

  if (preferred) {
    const existing = await db.getByName(preferred);
    if (existing) {
      const row = await db.updateIfHigher(existing.id, parsedScore.score, now);
      return {
        ok: true,
        status: 200,
        name: row.name,
        score: parsedScore.score,
        best: row.score,
        improved: row.score === parsedScore.score && parsedScore.score > existing.score
      };
    }
  }

  // Claim a unique name. Prefer the bare combo, then "Name 2", "Name 3", ...
  // If the client already has a numbered name that is still free, try that first.
  const taken = await db.listByBase(base);
  const order = [];
  if (preferred && !taken.includes(preferred)) order.push(preferred);
  const fallback = nextCandidate(base, taken);
  if (fallback && !order.includes(fallback)) order.push(fallback);
  for (let n = 2; n <= 50; n++) {
    const c = `${base} ${n}`;
    if (!order.includes(c)) order.push(c);
  }

  let lastErr = null;
  for (const candidate of order) {
    try {
      const row = await db.insert(candidate, base, parsedScore.score, now);
      return {
        ok: true,
        status: 201,
        name: row.name,
        score: parsedScore.score,
        best: row.score,
        improved: true,
        claimed: true
      };
    } catch (err) {
      if (err && err.code === 'UNIQUE') {
        lastErr = err;
        continue;
      }
      throw err;
    }
  }
  return { ok: false, status: 409, error: 'Could not find a free name. Try a new combo.' };
}

export async function deleteScore(db, id) {
  const num = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
  if (!Number.isInteger(num) || num < 1) {
    return { ok: false, status: 400, error: 'Missing score id.' };
  }
  const removed = await db.deleteById(num);
  if (!removed) return { ok: false, status: 404, error: 'No score with that id.' };
  return { ok: true, status: 200, deleted: num };
}

export function rankOf(top, name) {
  const hit = top.find((r) => r.name === name);
  return hit ? hit.rank : null;
}

export { MAX_SCORE, TOP_N };

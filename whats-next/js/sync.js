import { shouldPushState, slimForSync } from "./store.js";
/**
 * Sync hook for the Cloudflare relay (draft only for now).
 * Lists always live in localStorage first. When a relay is reachable, changes
 * are copied quietly, and a newer copy is pulled on open.
 *
 * Endpoints (see /workspace/whats-next/relay-draft/):
 *   GET  {relay}whatsnext/config
 *   POST {relay}whatsnext/sync     {device, updatedAt, state}
 *   GET  {relay}whatsnext/state?device=
 *   GET  {relay}whatsnext/tmdb?path=/search/tv&query=...
 */
export const KEEPALIVE_MAX = 60000; // browsers refuse keepalive bodies over 64 KB

export function createSync({ relayUrl, device, syncKey, load, save, enabled = true, onStatus, fetchImpl }) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const base = String(relayUrl || "").replace(/\/?$/, "/");
  let timer = null;
  let lastStatus = "local"; // local | synced | queued | error | off
  let lastSyncedAt = null;
  let lastError = "";
  function setStatus(s, err) {
    lastStatus = s;
    lastError = err || "";
    if (s === "synced") lastSyncedAt = new Date().toISOString();
    if (onStatus) { try { onStatus({ status: s, at: lastSyncedAt, error: lastError }); } catch (e) { /* ignore */ } }
  }

  function authHeaders(extra) {
    const h = Object.assign({}, extra || {});
    if (syncKey) h["X-WhatsNext-Key"] = syncKey;
    return h;
  }


  async function push(state) {
    if (!enabled || !base || base === "/") return false;
    // Never overwrite a non-empty backup with an empty list that has no
    // tombstones (a wipe from a failed load, a new tab, or a cleared store).
    const localShows = (state && state.shows) || [];
    if (localShows.length === 0) {
      const remote = await pull();
      if (!shouldPushState(state, remote)) {
        setStatus(remote ? "synced" : "local");
        return false;
      }
    }
    const body = JSON.stringify({ type: "whatsnext", device, updatedAt: state.updatedAt, state: slimForSync(state) });
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await doFetch(base + "whatsnext/sync", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body,
        // keepalive lets a small save finish while the page closes; a larger
        // body with keepalive is refused outright, so only use it when small.
        keepalive: body.length < KEEPALIVE_MAX,
        signal: ctrl.signal
      });
      let ok = res.ok;
      let err = ok ? "" : "http_" + res.status;
      if (ok) {
        try {
          const j = await res.json();
          if (j && j.ok === false) { ok = false; err = j.error || "rejected"; }
        } catch (e) { /* empty body is fine */ }
      } else {
        try { const j = await res.json(); if (j && j.error) err = j.error; } catch (e) { /* ignore */ }
      }
      setStatus(ok ? "synced" : "error", err);
      return ok;
    } catch (e) {
      setStatus("queued", "network");
      return false;
    } finally {
      clearTimeout(t);
    }
  }

  async function pull() {
    if (!enabled || !base || base === "/") return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await doFetch(base + "whatsnext/state?device=" + encodeURIComponent(device), {
        cache: "no-store",
        headers: authHeaders(),
        signal: ctrl.signal
      });
      if (!res.ok) return null;
      const j = await res.json();
      return j && j.state ? j.state : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  function queuePush(state) {
    if (!enabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => { push(state); }, 400);
  }

  return {
    status: () => (enabled ? lastStatus : "off"),
    info: () => ({ status: enabled ? lastStatus : "off", at: lastSyncedAt, error: lastError }),
    queuePush,
    pushNow: push,
    pull,
    async open(merge) {
      const remote = await pull();
      if (!remote) return load();
      const local = load();
      const next = merge(local, remote);
      save(next);
      // If the union still has shows (or an explicit clear), copy it back so
      // a sparse or empty backup is repaired. shouldPushState blocks a wipe.
      if (shouldPushState(next, remote)) queuePush(next);
      setStatus("synced");
      return next;
    }
  };
}

export function defaultRelayUrl() {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("relay") : null;
  if (q) return q.endsWith("/") ? q : q + "/";
  if (typeof location !== "undefined") {
    const host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return location.origin + "/";
    }
  }
  // Live hook, once Len says yes to a deploy. Until then the draft is unused.
  return "https://rep-relay.pages.dev/";
}

// Ephemeral, per-drawer-session GET reuse. Never share across roots or identities.
type Entry = { promise: Promise<Response>; expiresAt: number; controller: AbortController; consumers: number; settled: boolean };
type ReadOptions = { fresh?: boolean; signal?: AbortSignal };
type Options = { fetcher?: typeof fetch; now?: () => number; ttlMs?: number; maxEntries?: number };

function matchesResource(path: string, resource: string) {
  return path === resource || path.startsWith(resource + "/");
}

export function createDrawerReadCache({ fetcher = fetch, now = Date.now, ttlMs = 30_000, maxEntries = 32 }: Options = {}) {
  const entries = new Map<string, Entry>();
  const pending = new Set<Entry>();
  const listeners = new Set<() => void>();
  const revisions = new Map<string, number>();
  let generation = 0, globalRevision = 0, leases = 0;

  function invalidate(resources: readonly string[] = []) {
    const revision = ++generation;
    if (!resources.length) {
      entries.clear();
      revisions.clear();
      globalRevision = revision;
    } else {
      for (const resource of resources) revisions.set(resource, revision);
      for (const key of entries.keys()) {
        if (resources.some(resource => matchesResource(key.split("?")[0], resource))) entries.delete(key);
      }
    }
    for (const listener of listeners) listener();
  }
  function getRevision(resource: string) {
    let revision = globalRevision;
    for (const [path, value] of revisions) {
      if (matchesResource(resource, path) || matchesResource(path, resource)) revision = Math.max(revision, value);
    }
    return revision;
  }
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  function cancelPending() {
    entries.clear();
    for (const entry of pending) entry.controller.abort();
  }
  // Defer disposal through the StrictMode effect replay, not through a timer.
  function retain() {
    leases++;
    return () => {
      leases--;
      queueMicrotask(() => { if (!leases) cancelPending(); });
    };
  }

  function forCaller(key: string, entry: Entry, signal?: AbortSignal): Promise<Response> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    entry.consumers++;
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = () => {
        if (done) return false;
        done = true;
        signal?.removeEventListener("abort", abort);
        entry.consumers--;
        if (!entry.settled && entry.consumers === 0) {
          if (entries.get(key) === entry) entries.delete(key);
          entry.controller.abort();
        }
        return true;
      };
      const abort = () => { if (finish()) reject(signal?.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      entry.promise.then(response => {
        if (finish()) {
          try { resolve(response.clone()); } catch (error) { reject(error); }
        }
      }, error => { if (finish()) reject(error); });
    });
  }

  async function read(url: string, { fresh = false, signal }: ReadOptions = {}): Promise<Response> {
    if (signal?.aborted) throw signal.reason;
    if (!url.startsWith("/api/")) throw new Error("Invalid drawer read URL");
    const parsed = new URL(url, "https://drawer.invalid");
    if (parsed.origin !== "https://drawer.invalid" || !parsed.pathname.startsWith("/api/")) throw new Error("Invalid drawer read URL");
    parsed.searchParams.sort();
    const key = parsed.pathname + parsed.search;
    const existing = entries.get(key);
    if (!fresh && existing && existing.expiresAt > now()) return forCaller(key, existing, signal);
    entries.delete(key);
    const entry: Entry = { expiresAt: Infinity, promise: Promise.resolve(null as unknown as Response), controller: new AbortController(), consumers: 0, settled: false };
    pending.add(entry);
    entry.promise = (async () => {
      try {
        const response = await fetcher(url, { cache: "no-store", signal: entry.controller.signal });
        const payload = response.ok ? await response.clone().json().catch(() => null) : null;
        if (entry.controller.signal.aborted) throw entry.controller.signal.reason;
        if (entries.get(key) === entry) {
          const valid = payload?.ok === true || (parsed.pathname === "/api/professor/pauta" && Array.isArray(payload));
          if (response.ok && valid) entry.expiresAt = now() + ttlMs;
          else entries.delete(key);
        }
        return response;
      } catch (error) {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      } finally {
        entry.settled = true;
        pending.delete(entry);
      }
    })();
    entries.set(key, entry);
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    return forCaller(key, entry, signal);
  }

  return { read, invalidate, getRevision, subscribe, retain, cancelPending };
}

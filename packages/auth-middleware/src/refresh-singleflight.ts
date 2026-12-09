// Only coalesce an identical, currently running refresh HTTP request in this runtime.
// No successful token or authorization decision is cached after completion.
type Flight = { promise: Promise<Response>; controller: AbortController; waiters: number; settled: boolean };
const refreshFlights = new Map<string, Flight>();
const MAX_FLIGHTS = 256;

export function createAuthRefreshFetch(
  supabaseUrl: string,
  baseFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  requestSignal?: AbortSignal,
): typeof fetch {
  const tokenEndpoint = new URL("/auth/v1/token", supabaseUrl);
  const direct: typeof fetch = (input, init) => {
    const supplied = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = requestSignal && supplied ? AbortSignal.any([requestSignal, supplied]) : requestSignal ?? supplied;
    return baseFetch(input, signal ? { ...init, signal } : init);
  };
  return async (input, init) => {
    requestSignal?.throwIfAborted();
    // SDK refresh calls use a URL and a JSON body. Never intercept password
    // login, recovery, other hosts, non-refresh requests or caller cancellation.
    if (typeof Request !== "undefined" && input instanceof Request) return direct(input, init);
    const url = new URL(String(input), supabaseUrl);
    if (url.origin !== tokenEndpoint.origin || url.pathname !== tokenEndpoint.pathname ||
        url.search !== "?grant_type=refresh_token" || init?.method?.toUpperCase() !== "POST" ||
        typeof init.body !== "string" || init.signal || !globalThis.crypto?.subtle) {
      return direct(input, init);
    }
    try {
      const body = JSON.parse(init.body) as { refresh_token?: unknown };
      if (typeof body.refresh_token !== "string" || !body.refresh_token) return direct(input, init);
    } catch { return direct(input, init); }
    const headerPairs: [string, string][] = [];
    new Headers(init.headers).forEach((value, name) => headerPairs.push([name, value]));
    const identity = JSON.stringify([url.href, init.body, headerPairs.sort(), init.credentials, init.mode, init.redirect]);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
    const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    requestSignal?.throwIfAborted();
    let flight = refreshFlights.get(key);
    if (!flight) {
      if (refreshFlights.size >= MAX_FLIGHTS) return direct(input, { ...init, cache: "no-store" });
      const controller = new AbortController();
      // A refresh is shared only while it is in flight. Buffer the small Auth
      // response so cancellation also covers reading the network body.
      const promise = baseFetch(input, { ...init, cache: "no-store", signal: controller.signal })
        .then(async response => { await response.clone().arrayBuffer(); return response; });
      flight = { promise, controller, waiters: 0, settled: false };
      refreshFlights.set(key, flight);
      const current = flight;
      const clear = () => {
        current.settled = true;
        if (refreshFlights.get(key) === current) refreshFlights.delete(key);
      };
      void promise.then(clear, clear);
    }
    const current = flight;
    current.waiters++;
    let onAbort: (() => void) | undefined;
    try {
      if (!requestSignal) return (await current.promise).clone();
      const cancelled = new Promise<never>((_, reject) => {
        onAbort = () => reject(requestSignal.reason);
        requestSignal.addEventListener("abort", onAbort, { once: true });
        if (requestSignal.aborted) onAbort();
      });
      return (await Promise.race([current.promise, cancelled])).clone();
    } finally {
      if (onAbort) requestSignal?.removeEventListener("abort", onAbort);
      current.waiters--;
      if (!current.settled && current.waiters === 0) {
        if (refreshFlights.get(key) === current) refreshFlights.delete(key);
        current.controller.abort();
      }
    }
  };
}

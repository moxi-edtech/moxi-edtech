// Only coalesce an identical, currently running refresh HTTP request in this runtime.
// No successful token or authorization decision is cached after completion.
const refreshFlights = new Map<string, Promise<Response>>();
const MAX_FLIGHTS = 256;

export function createAuthRefreshFetch(
  supabaseUrl: string,
  baseFetch: typeof fetch = globalThis.fetch.bind(globalThis),
): typeof fetch {
  const tokenEndpoint = new URL("/auth/v1/token", supabaseUrl);
  return async (input, init) => {
    // SDK refresh calls use a URL and a JSON body. Never intercept password
    // login, recovery, other hosts, non-refresh requests or caller cancellation.
    if (typeof Request !== "undefined" && input instanceof Request) return baseFetch(input, init);
    const url = new URL(String(input), supabaseUrl);
    if (url.origin !== tokenEndpoint.origin || url.pathname !== tokenEndpoint.pathname ||
        url.search !== "?grant_type=refresh_token" || init?.method?.toUpperCase() !== "POST" ||
        typeof init.body !== "string" || init.signal || !globalThis.crypto?.subtle) {
      return baseFetch(input, init);
    }
    try {
      const body = JSON.parse(init.body) as { refresh_token?: unknown };
      if (typeof body.refresh_token !== "string" || !body.refresh_token) return baseFetch(input, init);
    } catch { return baseFetch(input, init); }
    const headerPairs: [string, string][] = [];
    new Headers(init.headers).forEach((value, name) => headerPairs.push([name, value]));
    const identity = JSON.stringify([url.href, init.body, headerPairs.sort(), init.credentials, init.mode, init.redirect]);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
    const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    let flight = refreshFlights.get(key);
    if (!flight) {
      if (refreshFlights.size >= MAX_FLIGHTS) return baseFetch(input, { ...init, cache: "no-store" });
      flight = baseFetch(input, { ...init, cache: "no-store" });
      refreshFlights.set(key, flight);
      const clear = () => { if (refreshFlights.get(key) === flight) refreshFlights.delete(key); };
      void flight.then(clear, clear);
    }
    // Each SDK caller consumes its own body and writes its own cookies.
    return (await flight).clone();
  };
}

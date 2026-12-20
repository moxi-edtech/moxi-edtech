type Flight = { promise: Promise<unknown>; controller: AbortController; users: Set<symbol>; preload: boolean };

/** No resolved payloads are retained; only concurrent reads in a single auth epoch coalesce. */
export function createPortalReadScope(fetcher: typeof fetch = (input, init) => fetch(input, init)) {
  const flights = new Map<string, Flight>();
  const lastAt = new Map<string, number>();
  return {
    reset() {
      for (const flight of flights.values()) flight.controller.abort();
      flights.clear();
      lastAt.clear();
    },
    acquire(id: string, url: string, options: { force: boolean; gap: number; preload?: boolean }) {
      const existing = flights.get(id);
      if (existing) return existing;
      const now = Date.now();
      const previous = lastAt.get(id);
      if (!options.force && previous !== undefined && now - previous < options.gap) return;
      lastAt.delete(id);
      lastAt.set(id, now);
      if (lastAt.size > 64) lastAt.delete(lastAt.keys().next().value!);
      const controller = new AbortController();
      const flight: Flight = {
        controller, users: new Set(), preload: options.preload ?? false,
        promise: fetcher(url, { cache: "no-store", signal: controller.signal })
          .then(response => {
            if (!response.ok) throw new Error(`Não foi possível actualizar (${response.status}).`);
            return response.json();
          })
          .catch(error => {
            if (flights.get(id) === flight) lastAt.delete(id);
            throw error;
          })
          .finally(() => { if (flights.get(id) === flight) flights.delete(id); }),
      };
      flights.set(id, flight);
      return flight;
    },
    release(id: string, flight: Flight, user: symbol) {
      flight.users.delete(user);
      if (!flight.users.size && !flight.preload && flights.get(id) === flight) {
        flights.delete(id);
        lastAt.delete(id);
        flight.controller.abort();
      }
    },
  };
}

/**
 * Sprint 0 instrumentation for the school setup runtime.
 *
 * This module only measures. It must not change authorization, query shape or
 * response payloads. Enable emission with SETUP_PERF_TELEMETRY=1; outside
 * production it is on by default, in production it stays off unless enabled.
 */

export type TelemetryCounter = "rpc" | "table" | "auth";

export type TelemetryMeta = string | number | boolean | null;

export type TelemetryPhase = { name: string; ms: number };

export type RequestTelemetry = {
  route: string;
  phases: TelemetryPhase[];
  counters: Record<TelemetryCounter, number>;
  meta: Record<string, TelemetryMeta>;
  measure<T>(name: string, fn: () => Promise<T> | T): Promise<T>;
  count(kind: TelemetryCounter, by?: number): void;
  setMeta(key: string, value: TelemetryMeta): void;
};

export function telemetryEnabled(): boolean {
  if (process.env.SETUP_PERF_TELEMETRY === "0") return false;
  if (process.env.SETUP_PERF_TELEMETRY === "1") return true;
  return process.env.NODE_ENV !== "production";
}

function now() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

export function createRequestTelemetry(route: string): RequestTelemetry {
  const phases: TelemetryPhase[] = [];
  const counters: Record<TelemetryCounter, number> = { rpc: 0, table: 0, auth: 0 };
  const meta: Record<string, TelemetryMeta> = {};

  return {
    route,
    phases,
    counters,
    meta,
    async measure<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
      const started = now();
      try {
        return await fn();
      } finally {
        phases.push({ name, ms: round(now() - started) });
      }
    },
    count(kind: TelemetryCounter, by = 1) {
      counters[kind] += by;
    },
    setMeta(key: string, value: TelemetryMeta) {
      meta[key] = value;
    },
  };
}

export function formatServerTiming(phases: TelemetryPhase[], totalMs: number): string {
  const entries = phases.map((phase) => {
    const name = phase.name.replace(/[^a-zA-Z0-9_.-]/g, "_").toLowerCase() || "phase";
    return `${name};dur=${round(phase.ms)}`;
  });
  entries.push(`total;dur=${round(totalMs)}`);
  return entries.join(", ");
}

export function formatCounters(counters: Record<TelemetryCounter, number>): string {
  return `rpc=${counters.rpc};table=${counters.table};auth=${counters.auth}`;
}

type RouteHandler<Ctx> = (
  request: Request,
  context: Ctx,
  telemetry: RequestTelemetry,
) => Promise<Response> | Response;

/**
 * Wraps a Next.js route handler with request-scoped timing. Measurement is
 * additive: the handler always runs and its response is returned untouched.
 */
export function withRequestTelemetry<Ctx = unknown>(route: string, handler: RouteHandler<Ctx>) {
  return async (request: Request, context: Ctx): Promise<Response> => {
    const telemetry = createRequestTelemetry(route);
    const started = now();
    try {
      const response = await handler(request, context, telemetry);
      const total = now() - started;
      if (telemetryEnabled()) {
        response.headers.set("Server-Timing", formatServerTiming(telemetry.phases, total));
        response.headers.set("X-Setup-Telemetry", formatCounters(telemetry.counters));
        logTelemetry(telemetry, response.status, total);
      }
      return response;
    } catch (error) {
      if (telemetryEnabled()) {
        logTelemetry(telemetry, 500, now() - started, error);
      }
      throw error;
    }
  };
}

function logTelemetry(
  telemetry: RequestTelemetry,
  status: number,
  totalMs: number,
  error?: unknown,
) {
  console.info(JSON.stringify({
    event: "school_setup_request",
    route: telemetry.route,
    status,
    total_ms: round(totalMs),
    phases: telemetry.phases,
    counters: telemetry.counters,
    meta: telemetry.meta,
    error: error instanceof Error ? error.message : error ? String(error) : null,
  }));
}

type CountedMethod = (...args: unknown[]) => unknown;

/**
 * Counts Supabase Data API calls made through `.rpc()` and `.from()`.
 * It returns a view over the same client; builders and auth still point at the
 * original instance. Calls made through `.schema()` are not counted.
 */
export function instrumentSupabaseClient<T extends object>(
  client: T,
  telemetry: RequestTelemetry,
): T {
  const wrap = (kind: TelemetryCounter, method: CountedMethod): CountedMethod =>
    (...args: unknown[]) => {
      telemetry.count(kind);
      return method.apply(client, args);
    };

  return new Proxy(client, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === "rpc" && typeof value === "function") {
        return wrap("rpc", value as CountedMethod);
      }
      if (property === "from" && typeof value === "function") {
        return wrap("table", value as CountedMethod);
      }
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    },
  }) as T;
}

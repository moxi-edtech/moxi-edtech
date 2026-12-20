/**
 * Compatibilidade Safari 15 (iPhone 6s / iOS 15) e Chrome/Android 90
 * (WebView antiga actualizável) — APIs ausentes ou
 * restritas nesse baseline e captura sanitizada de erros do cliente.
 * Sem tokens, cookies, query strings ou dados pessoais em nenhum payload.
 */

export function createUuid(): string {
  const c: Crypto | undefined = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** AbortSignal.timeout (Chrome 103/Safari 16) e AbortSignal.any
 * (Chrome 116/Safari 17.4) não existem no baseline: combinar à mão. */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  const live = signals.filter(Boolean);
  if (live.length === 1) return live[0];
  const anyFn = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === "function") return anyFn.call(AbortSignal, live);
  const controller = new AbortController();
  for (const signal of live) {
    if (signal.aborted) { controller.abort(signal.reason); break; }
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

export function timeoutSignal(ms: number, parent?: AbortSignal): AbortSignal {
  const timeoutFn = (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout;
  const own = typeof timeoutFn === "function" ? timeoutFn.call(AbortSignal, ms) : (() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("TimeoutError")), ms);
    return controller.signal;
  })();
  return parent ? anySignal([parent, own]) : own;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const LONG_TOKEN_RE = /\b[A-Za-z0-9_-]{32,}\b/g;
const URL_RE = /https?:\/\/[^\s)'"]+/g;

export function sanitizeText(value: unknown, max = 500): string {
  let text = typeof value === "string" ? value : value instanceof Error ? value.message : String(value ?? "");
  text = text.replace(URL_RE, (url) => {
    try { return new URL(url).pathname; } catch { return "[url]"; }
  });
  text = text
    .replace(JWT_RE, "[token]")
    .replace(EMAIL_RE, "[email]")
    .replace(UUID_RE, "[id]")
    .replace(LONG_TOKEN_RE, "[token]")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, max);
}

/** Rota sem query e com identificadores substituídos — nunca dados do aluno. */
export function sanitizeRoute(pathname: unknown): string {
  const raw = typeof pathname === "string" ? pathname.split(/[?#]/)[0] : "/";
  const clean = raw
    .split("/")
    .map((seg) => (/^[0-9a-f-]{16,}$/i.test(seg) || /^\d+$/.test(seg) ? ":id" : seg))
    .join("/");
  return sanitizeText(clean || "/", 200);
}

export type ClientErrorReport = {
  name: string;
  message: string;
  stack: string;
  digest: string | null;
  route: string;
  userAgent: string;
  deploy: string | null;
  cache: string;
  at: string;
};

export function buildClientErrorReport(
  error: unknown,
  context: { digest?: string; route?: string; userAgent?: string; deploy?: string | null; cache?: string; at?: string } = {},
): ClientErrorReport {
  const err = error instanceof Error ? error : new Error(sanitizeText(error));
  return {
    name: sanitizeText(err.name || "Error", 80),
    message: sanitizeText(err.message),
    stack: sanitizeText((err.stack || "").split("\n").slice(0, 8).join(" | "), 1200),
    digest: context.digest ? sanitizeText(context.digest, 80) : null,
    route: sanitizeRoute(context.route ?? (typeof location !== "undefined" ? location.pathname : "/")),
    userAgent: sanitizeText(context.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : ""), 200),
    deploy: context.deploy ? sanitizeText(context.deploy, 80) : null,
    cache: sanitizeText(context.cache ?? "unknown", 120),
    at: context.at ?? new Date().toISOString(),
  };
}

const seen = new Map<string, number>();
let sentThisSession = 0;
export const CLIENT_ERROR_SESSION_CAP = 5;
export const CLIENT_ERROR_DEDUPE_MS = 60_000;

/** Deduplicação + tecto por sessão (amostragem): o mesmo erro não inunda. */
export function shouldSendClientError(report: ClientErrorReport, now = Date.now()): boolean {
  if (sentThisSession >= CLIENT_ERROR_SESSION_CAP) return false;
  const key = `${report.name}|${report.message}|${report.route}`;
  const last = seen.get(key);
  if (last !== undefined && now - last < CLIENT_ERROR_DEDUPE_MS) return false;
  seen.set(key, now);
  if (seen.size > 50) seen.delete(seen.keys().next().value as string);
  sentThisSession += 1;
  return true;
}

async function cacheState(): Promise<string> {
  try {
    const controlled = typeof navigator !== "undefined" && "serviceWorker" in navigator
      ? Boolean(navigator.serviceWorker.controller) : false;
    const names = typeof caches !== "undefined" ? await caches.keys() : [];
    return `sw:${controlled ? "controlled" : "none"} caches:${names.length}`;
  } catch { return "unknown"; }
}

function deployVersion(): string | null {
  try {
    return document.querySelector('meta[name="klasse-deploy"]')?.getAttribute("content") ?? null;
  } catch { return null; }
}

/** Fire-and-forget, sem credenciais: nunca bloqueia nem mascara o erro. */
export function reportClientError(error: unknown, digest?: string): void {
  try {
    void cacheState().then((cache) => {
      const report = buildClientErrorReport(error, { digest, cache, deploy: deployVersion() });
      if (!shouldSendClientError(report)) return;
      const body = JSON.stringify(report);
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        if (navigator.sendBeacon("/api/client-errors", new Blob([body], { type: "application/json" }))) return;
      }
      void fetch("/api/client-errors", {
        method: "POST", body, credentials: "omit", keepalive: true,
        headers: { "content-type": "application/json" },
      }).catch(() => undefined);
    }).catch(() => undefined);
  } catch { /* instrumentação nunca pode partir a página de erro */ }
}

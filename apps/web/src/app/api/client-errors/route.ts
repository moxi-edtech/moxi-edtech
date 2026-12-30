import { NextResponse } from "next/server";
import { sanitizeRoute, sanitizeText } from "@/lib/browser-compat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY = 8192;

/**
 * Recepção de erros do cliente (ex.: Safari 15). Sem autenticação porque o
 * erro pode ocorrer antes do login; em troca, payload pequeno, whitelist de
 * campos e re-sanitização no servidor. Nada é persistido — só log estruturado
 * (Cloudflare Observability). Sem tokens, cookies ou dados pessoais.
 */
export async function POST(request: Request) {
  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > MAX_BODY) return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw) as Record<string, unknown>; } catch {
    return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
  }
  console.error(JSON.stringify({
    kind: "client-error",
    name: sanitizeText(data.name, 80),
    message: sanitizeText(data.message),
    stack: sanitizeText(data.stack, 1200),
    digest: data.digest ? sanitizeText(data.digest, 80) : null,
    route: sanitizeRoute(data.route),
    userAgent: sanitizeText(data.userAgent, 200),
    deploy: data.deploy ? sanitizeText(data.deploy, 80) : null,
    cache: sanitizeText(data.cache, 120),
    at: sanitizeText(data.at, 40),
  }));
  return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
}

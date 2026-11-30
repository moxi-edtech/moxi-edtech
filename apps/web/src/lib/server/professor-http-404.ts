import "server-only";
import { after } from "next/server";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { HTTP_404_API_FALLBACK, isCorrelationId, isHttp404Route, type Http404Action } from "@/lib/professor/http-404-contract";

// Only the actual server response may generate this authoritative event. Never
// record a raw URL, query, body, headers, exception, or a student's identifier.
export function reportProfessor404<T extends Response>(
  escolaId: string | null | undefined, route: string, response: T,
  action: Http404Action = "HTTP_404_API_RESOURCE",
): T {
  if (response.status !== 404 || !isCorrelationId(escolaId) || !isHttp404Route(action, route)) return response;
  const requestId = crypto.randomUUID();
  response.headers.set("X-Correlation-ID", requestId);
  response.headers.set("Cache-Control", "private, no-store");
  console.warn("[professor-http-404]", { status: 404, action, route, escolaId, requestId });
  try {
    after(async () => {
      try {
        const { error } = await createServiceRoleClient().from("audit_logs").insert({
          escola_id: escolaId, portal: "professor", acao: action, action,
          tabela: "http_404", entity: route, command_center_source: "server_operation",
          details: { status: 404, request_id: requestId },
        });
        if (error) console.warn("PROFESSOR_HTTP_404_PERSIST_FAILED", { requestId });
      } catch {
        console.warn("PROFESSOR_HTTP_404_PERSIST_FAILED", { requestId });
      }
    });
  } catch {
    // Outside a request scope (e.g. a direct unit test), never change its result.
    console.warn("PROFESSOR_HTTP_404_SCHEDULE_FAILED", { requestId });
  }
  return response;
}

async function verifiedMissingRouteSchool(requested?: string): Promise<string | null> {
  try {
    const db = await supabaseServer();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user) return null;
    const escolaId = await resolveEscolaIdForUser(db, user.id, requested);
    if (!isCorrelationId(escolaId)) return null;
    const { data: members, error: memberError } = await db.from("escola_users")
      .select("papel").eq("escola_id", escolaId).eq("user_id", user.id)
      .in("papel", ["professor", "admin", "admin_escola", "staff_admin"]).limit(1);
    return !memberError && members?.length ? escolaId : null;
  } catch { return null; }
}

// Genuine HTTP 404 for a route that has no page; the catch-all must not load
// data or trust a path parameter as proof of school membership.
export async function missingProfessorPage(requested?: string) {
  const school = await verifiedMissingRouteSchool(requested);
  const home = school ? "/escola/" + school + "/professor" : "/professor";
  const response = new Response(
    '<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Página não encontrada · KLASSE</title><main><h1>Página não encontrada</h1><p>Este endereço já não está disponível.</p><a href="' + home + '">Voltar ao portal do professor</a></main></html>',
    { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } },
  );
  return reportProfessor404(school, requested ? "/escola/[id]/professor/[...unmatched]" : "/professor/[...unmatched]", response, "HTTP_404_PAGE");
}

export async function missingProfessorApi() {
  const school = await verifiedMissingRouteSchool();
  return reportProfessor404(school, HTTP_404_API_FALLBACK, Response.json(
    { ok: false, code: "ENDPOINT_NOT_FOUND", error: "Endereço da API não encontrado." },
    { status: 404, headers: { "Cache-Control": "private, no-store" } },
  ), "HTTP_404_API_ENDPOINT");
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";

export const dynamic = "force-dynamic";
const uuid = z.string().uuid();
const reason = z.string().trim().min(10).max(500);
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive"), sourceId: uuid, canonicalId: uuid, operationId: uuid, reason }),
  z.object({ action: z.literal("restore"), archiveId: uuid, operationId: uuid, reason }),
]);
const fail = (error: string, status: number, code?: string) =>
  NextResponse.json({ ok: false, error, code }, { status, headers: { "Cache-Control": "no-store" } });
const success = (data: object) => NextResponse.json({ ok: true, ...data }, { headers: { "Cache-Control": "no-store" } });

async function context(req: Request) {
  const s = await supabaseServerTyped<any>();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return { error: fail("Não autenticado.", 401) } as const;
  const requested = new URL(req.url).searchParams.get("escolaId");
  if (requested && !uuid.safeParse(requested).success) return { error: fail("Escola inválida.", 400) } as const;
  const escolaId = await resolveEscolaIdForUser(s as any, user.id, requested ?? undefined);
  if (!escolaId || (requested && requested !== escolaId)) return { error: fail("Sem acesso à escola.", 403) } as const;
  const access = await requireRoleInSchool({ supabase: s as any, escolaId, roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP] });
  if (access.error) return { error: access.error } as const;
  return { s, escolaId } as const;
}

function rpcFailure(error: { code?: string; message?: string }) {
  if (error.code === "42501") return fail("Sem permissão para esta operação.", 403);
  if (error.code === "22023") return fail("Pedido inválido.", 400);
  if (error.code === "40001" || error.code === "40P01") return fail("Os registos foram alterados. Actualize a revisão e tente novamente.", 409, "IDENTITY_RETRY");
  if (error.code === "P0001" && error.message?.startsWith("IDENTITY_"))
    return fail("A identidade ou os vínculos precisam de revisão. Nenhum registo foi alterado.", 409, error.message);
  return fail("Não foi possível concluir a consulta de identidades.", 503, "IDENTITY_UNAVAILABLE");
}
const PAGE_SIZE = 25;

export async function GET(req: Request) {
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const { s, escolaId } = ctx;
  const params = new URL(req.url).searchParams;
  const action = params.get("action") ?? "list";
  if (action === "preview") {
    const sourceId = uuid.safeParse(params.get("sourceId"));
    const canonicalId = uuid.safeParse(params.get("canonicalId"));
    if (!sourceId.success || !canonicalId.success || sourceId.data === canonicalId.data) return fail("Seleccione dois processos.", 400);
    const { data, error } = await s.rpc("student_identity_review_preview", { p_escola_id: escolaId, p_source_id: sourceId.data, p_canonical_id: canonicalId.data });
    if (error) return rpcFailure(error);
    return success({ preview: data });
  }
  if (action === "list") {
    const left = params.get("afterLeft"), right = params.get("afterRight");
    if ((left === null) !== (right === null) || (left && (!uuid.safeParse(left).success || !uuid.safeParse(right).success))) return fail("Cursor inválido.", 400);
    const { data, error } = await s.rpc("student_identity_review_list", { p_escola_id: escolaId, p_after_left: left, p_after_right: right, p_limit: PAGE_SIZE + 1 });
    if (error) return rpcFailure(error);
    if (!Array.isArray(data)) return fail("Resposta inválida.", 503);
    return success({ items: data.slice(0, PAGE_SIZE), hasMore: data.length > PAGE_SIZE });
  }
  if (action === "archived") {
    const after = params.get("after");
    if (after && !uuid.safeParse(after).success) return fail("Cursor inválido.", 400);
    const { data, error } = await s.rpc("student_identity_archive_list", { p_escola_id: escolaId, p_after: after, p_limit: PAGE_SIZE + 1 });
    if (error) return rpcFailure(error);
    if (!Array.isArray(data)) return fail("Resposta inválida.", 503);
    return success({ items: data.slice(0, PAGE_SIZE), hasMore: data.length > PAGE_SIZE });
  }
  return fail("Acção inválida.", 400);
}

export async function POST(req: Request) {
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const { s, escolaId } = ctx;
  const parsed = mutation.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Pedido inválido. Indique o motivo da revisão.", 400);
  const body = parsed.data;
  if (body.action === "archive" && body.sourceId === body.canonicalId) return fail("Seleccione dois processos diferentes.", 400);
  const result = body.action === "archive"
    ? await s.rpc("student_identity_archive", { p_escola_id: escolaId, p_source_id: body.sourceId, p_canonical_id: body.canonicalId, p_operation_id: body.operationId, p_reason: body.reason })
    : await s.rpc("student_identity_restore", { p_escola_id: escolaId, p_archive_id: body.archiveId, p_operation_id: body.operationId, p_reason: body.reason });
  if (result.error) return rpcFailure(result.error);
  if (!result.data || result.data.ok !== true) return fail("Não foi possível confirmar a operação.", 503);
  return success({ result: result.data });
}

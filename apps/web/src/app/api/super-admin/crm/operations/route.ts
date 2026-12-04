import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
const area = z.enum(["comercial", "implementacao", "suporte", "financeiro", "tecnologia"]);
const uuid = z.string().uuid();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), nome_escola: z.string().trim().min(1).max(255), nome_contacto: z.string().trim().max(255), telefone: z.string().trim().max(50), internal_owner_id: uuid.nullable() }),
  z.object({ action: z.literal("edit"), id: uuid, updated_at: z.string().datetime({ offset: true }).nullable(), internal_owner_id: uuid.nullable(), etapa: z.enum(["prospeccao", "contacto", "apresentacao", "negociacao", "perdido"]), motivo_perda: z.string().trim().max(2000), proxima_acao: z.string().trim().max(255), proxima_acao_data: z.string().datetime({ offset: true }).nullable() }),
  z.object({ action: z.literal("member"), email: z.string().trim().email(), area }),
  z.object({ action: z.literal("member_status"), user_id: uuid, ativo: z.boolean() }),
]);
const fields = "id,nome_escola,nome_contacto,telefone,etapa,motivo_perda,proxima_acao,proxima_acao_data,internal_owner_id,onboarding_request_id,updated_at";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const db = auth.supabase as any;
  const page = Number(new URL(request.url).searchParams.get("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return json({ error: "Página inválida." }, 400);
  const [leads, members] = await Promise.all([
    db.from("crm_leads").select(fields, { count: "exact" }).order("updated_at", { ascending: false, nullsFirst: false }).order("id").range(page * 50, page * 50 + 49),
    db.from("crm_internal_members").select("user_id,nome,area,ativo").order("nome").order("user_id"),
  ]);
  if (leads.error || members.error) return json({ error: "Não foi possível carregar o CRM." }, 500);
  return json({ leads: leads.data, total: leads.count, members: members.data });
}

export async function POST(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Dados inválidos." }, 400);
  const db = auth.supabase as any;
  const body = parsed.data;
  let result;
  switch (body.action) {
    case "create":
      result = await db.from("crm_leads").insert({ nome_escola: body.nome_escola, nome_contacto: body.nome_contacto || null, telefone: body.telefone || null, internal_owner_id: body.internal_owner_id }).select("id").single();
      break;
    case "edit": {
      if (body.etapa === "perdido" && !body.motivo_perda) return json({ error: "Indique o motivo da perda." }, 400);
      let query = db.from("crm_leads").update({ internal_owner_id: body.internal_owner_id, etapa: body.etapa, motivo_perda: body.etapa === "perdido" ? body.motivo_perda : null, proxima_acao: body.proxima_acao || null, proxima_acao_data: body.proxima_acao_data })
        .eq("id", body.id).is("onboarding_request_id", null).neq("etapa", "ganho");
      query = body.updated_at ? query.eq("updated_at", body.updated_at) : query.is("updated_at", null);
      result = await query.select("id").maybeSingle();
      if (!result.error && !result.data) return json({ error: "O registo mudou ou já foi convertido. Actualize a lista." }, 409);
      break;
    }
    case "member":
      result = await db.rpc("crm_internal_add_member", { p_email: body.email, p_area: body.area });
      break;
    case "member_status":
      result = await db.from("crm_internal_members").update({ ativo: body.ativo }).eq("user_id", body.user_id).select("user_id").single();
      break;
  }
  if (result.error) {
    if (result.error.code === "42501") return json({ error: "Acesso negado." }, 403);
    if (["23505", "23514", "22023", "PGRST116"].includes(result.error.code)) return json({ error: "Conta ou responsável indisponível, duplicado ou inválido." }, 409);
    return json({ error: "Não foi possível concluir a operação." }, 500);
  }
  return json({ ok: true });
}

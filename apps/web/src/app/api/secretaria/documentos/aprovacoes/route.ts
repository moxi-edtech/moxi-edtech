import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { K12_DOCUMENTOS_ROLE_GROUP } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const DecisionSchema = z.object({
  pedidoId: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
  motivo: z.string().trim().min(5).max(500),
});

async function authorize(request: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, error: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  const params = new URL(request.url).searchParams;
  const actor = params.get("actor");
  const school = params.get("school");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id)) return { supabase, error: NextResponse.json({ ok: false, error: "Contexto de acesso alterado." }, { status: 403 }) };
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school);
  if (!escolaId) return { supabase, error: NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 }) };
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_DOCUMENTOS_ROLE_GROUP] });
  if (authz.error) return { supabase, error: authz.error };
  return { supabase, user: auth.user, escolaId, error: null };
}

export async function GET(request: Request) {
  try {
    const authz = await authorize(request);
    if (authz.error || !authz.escolaId) return authz.error;
    const params = new URL(request.url).searchParams;
    const page = Number(params.get("page") ?? 1);
    const q = (params.get("q") ?? "").trim().slice(0, 100);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return NextResponse.json({ ok: false, error: "Página inválida" }, { status: 400 });
    const { data, error } = await authz.supabase.rpc("documentos_aprovacoes_pagina", {
      p_escola_id: authz.escolaId, p_page: page, p_query: q,
    });
    if (error) throw error;
    return NextResponse.json(data);
  } catch (error) {
    console.error("[SECRETARIA_DOCUMENTOS_APROVACOES_GET]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível carregar as aprovações" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authz = await authorize(request);
    if (authz.error || !authz.escolaId || !authz.user) return authz.error;
    const parsed = DecisionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, error: "Pedido e decisão são obrigatórios" }, { status: 400 });
    const { data: pedido, error } = await authz.supabase.rpc("klasse_decidir_documento_gratuito_v1", {
      p_escola_id: authz.escolaId, p_id: parsed.data.pedidoId, p_decision: parsed.data.decision, p_reason: parsed.data.motivo,
    });
    if (error) {
      const status = error.code === "42501" ? 403 : ["PT409","40001"].includes(error.code) ? 409 : error.code === "22023" ? 400 : 503;
      return NextResponse.json({ ok: false, error: status === 409 ? "Pedido já tratado ou não encontrado." : status === 403 ? "Sem autorização para decidir." : status === 400 ? "Informe um motivo válido." : "Não foi possível confirmar a decisão.", code: status === 409 ? "REQUEST_ALREADY_HANDLED" : undefined }, { status });
    }
    if (!pedido) return NextResponse.json({ ok: false, error: "Decisão não confirmada." }, { status: 503 });
    return NextResponse.json({ ok: true, item: pedido, message: parsed.data.decision === "approve" ? "Pedido aprovado. O aluno já pode emitir o documento." : "Pedido rejeitado com motivo." });
  } catch (error) {
    console.error("[SECRETARIA_DOCUMENTOS_APROVACOES_POST]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível decidir este pedido" }, { status: 500 });
  }
}

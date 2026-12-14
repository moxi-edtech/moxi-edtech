import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const payloadSchema = z.object({
  escolaId: z.string().min(1).optional(),
  pagamento_id: z.string().uuid().nullish(),
  transacao_id: z.string().uuid().nullish(),
  aluno_id: z.string().uuid().nullish(),
  mensalidade_id: z.string().uuid().nullish(),
  settle_meta: z.record(z.any()).optional(),
}).superRefine((value, ctx) => {
  if (Boolean(value.pagamento_id) === Boolean(value.transacao_id)) {
    ctx.addIssue({ code: "custom", message: "Seleccione um pagamento ou uma transação." });
  }
  if (value.transacao_id && !value.aluno_id) {
    ctx.addIssue({ code: "custom", message: "Aluno obrigatório para conciliação." });
  }
});

export async function POST(request: Request) {
  try {
    const key = request.headers.get("Idempotency-Key")?.trim();
    if (!key || key.length > 200) return NextResponse.json({ ok: false, error: "Idempotency-Key inválida" }, { status: 400 });
    const parsed = payloadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Payload inválido" }, { status: 400 });
    const supabase = await supabaseServerTyped<any>();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    const escolaId = await resolveEscolaIdForUser(supabase, user.id, parsed.data.escolaId);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    const { error: roleError } = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
    if (roleError) return roleError;
    const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_escola_id");
    if (tenantError || tenantId !== escolaId) return NextResponse.json({ ok: false, error: "Contexto escolar inválido" }, { status: 403 });

    // Imported movements use the existing atomic reconciliation RPC.
    // The SQL candidate must be installed BEFORE promoting this route.
    if (parsed.data.transacao_id) {
      const { data, error } = await supabase.rpc("confirmar_conciliacao_transacao", {
        p_escola_id: escolaId,
        p_transacao_id: parsed.data.transacao_id,
        p_aluno_id: parsed.data.aluno_id,
        p_mensalidade_id: parsed.data.mensalidade_id ?? null,
        p_user_id: user.id,
      });
      if (error || data?.ok !== true || !data?.pagamento_id) {
        return NextResponse.json({ ok: false, error: error?.message ?? data?.erro ?? "Conciliação não concluída." }, { status: error?.code === "42501" ? 403 : 409 });
      }
      return NextResponse.json({ ok: true, data: data.data, pagamento_id: data.pagamento_id, idempotent: data.idempotent === true });
    }

    // No generic idempotency lookup: a payment ID is the settlement identity.
    const { data, error } = await supabase.rpc("financeiro_settle_pagamento", {
      p_escola_id: escolaId,
      p_pagamento_id: parsed.data.pagamento_id,
      p_settle_meta: { origem: "conciliacao_ui", idempotency_key: key },
    });
    if (error || !data || data.status !== "settled") return NextResponse.json({ ok: false, error: error?.message ?? "Liquidação não concluída." }, { status: error?.code === "42501" ? 403 : 409 });
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    console.error("Conciliação:", e);
    return NextResponse.json({ ok: false, error: "Não foi possível conciliar o pagamento." }, { status: 500 });
  }
}

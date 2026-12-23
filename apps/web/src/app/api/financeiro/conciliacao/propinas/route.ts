import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleInSchool } from "@/lib/authz";
import { ordenarPropinasAbertas } from "@/lib/financeiro/conciliacao-propinas";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

/** Propinas em aberto de um aluno, de todos os anos, porque a dívida mais antiga é paga primeiro. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });

  const { error: roleError } = await requireRoleInSchool({
    supabase,
    escolaId,
    roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP],
  });
  if (roleError) return roleError;

  const alunoId = z.string().uuid().safeParse(new URL(request.url).searchParams.get("alunoId"));
  if (!alunoId.success) return NextResponse.json({ ok: false, error: "Aluno inválido" }, { status: 400 });

  const query = supabase
    .from("mensalidades")
    .select("id, mes_referencia, ano_referencia, data_vencimento, created_at, valor, valor_previsto, valor_pago_total")
    .eq("escola_id", escolaId)
    .eq("aluno_id", alunoId.data)
    .or("status.is.null,status.not.in.(pago,cancelado,isento)");

  const { data, error } = await applyKf2ListInvariants(query, {
    defaultLimit: 200,
    maxLimit: 200,
    order: [{ column: "data_vencimento", ascending: true }],
    tieBreakerColumn: "id",
  });
  if (error) {
    console.error("[conciliacao/propinas]", error.code);
    return NextResponse.json({ ok: false, error: "Não foi possível carregar as propinas." }, { status: 500 });
  }
  return NextResponse.json(
    { ok: true, propinas: ordenarPropinasAbertas(data ?? []) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

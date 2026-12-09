import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { assertPortalAccess } from "@/lib/portalAccess";

export async function GET(req: Request) {
  try {
    const s = await supabaseServerTyped<Database>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const portalCheck = await assertPortalAccess(s as any, user.id, "secretaria");
    if (!portalCheck.ok) {
      return NextResponse.json({ ok: false, error: portalCheck.error }, { status: portalCheck.status });
    }

    const url = new URL(req.url);
    const escolaIdParam = url.searchParams.get("escolaId") || null;
    const escolaId = await resolveEscolaIdForUser(s as any, user.id, escolaIdParam);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const authz = await authorizeEscolaAction(s as any, escolaId, user.id, []);
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });

    let query = s
      .from("alunos")
      .select("id, nome, codigo_ativacao, created_at, acesso_liberado, responsavel_contato, telefone_responsavel, encarregado_telefone")
      .eq("escola_id", escolaId)
      .is("deleted_at", null)
      .or("acesso_liberado.eq.false,usuario_auth_id.is.null,profile_id.is.null")
      .eq("acesso_bloqueado", false)
      .not("status", "in", "(inativo,suspenso,transferido,desistente)")
      .order("created_at", { ascending: false });

    query = applyKf2ListInvariants(query, { defaultLimit: 50 });

    const { data, error } = await query;

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    const items = (data || []).map((row: any) => {
      const telefone = row.responsavel_contato || row.telefone_responsavel || row.encarregado_telefone || null;
      return {
        id: row.id,
        nome: row.nome,
        codigo_ativacao: row.codigo_ativacao ?? null,
        acesso_liberado: row.acesso_liberado === true,
        criado_em: row.created_at ?? null,
        telefone,
      };
    });

    return NextResponse.json({ ok: true, items });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

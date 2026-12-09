import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { assertPortalAccess } from "@/lib/portalAccess";

export async function GET(req: Request) {
  try {
    const s = await supabaseServerTyped<Database>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const url = new URL(req.url);
    const escolaIdParam = url.searchParams.get("escolaId") || null;
    const portalCheck = await assertPortalAccess(s as any, user.id, "secretaria", escolaIdParam);
    if (!portalCheck.ok) {
      return NextResponse.json({ ok: false, error: portalCheck.error }, { status: portalCheck.status });
    }
    const escolaId = portalCheck.escolaId;

    let query = s
      .from("alunos")
      .select("id, nome, codigo_ativacao, created_at, responsavel_contato, telefone_responsavel, encarregado_telefone")
      .eq("escola_id", escolaId)
      .is("deleted_at", null)
      .eq("acesso_liberado", false)
      .not("status", "eq", "inativo")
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

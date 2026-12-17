import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { recordAuditServer } from "@/lib/audit";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";


// DELETE OU POST (estamos usando POST na UI)
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const alunoId = id;
    if (!alunoId) {
      return NextResponse.json(
        { ok: false, error: "ID do aluno não fornecido" },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const reason: string =
      (body?.reason as string | undefined)?.trim() ||
      "Aluno arquivado pela secretaria";

    // 1) Usuário logado (cliente normal, com RLS)
    const s = await supabaseServerTyped<any>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) {
      return NextResponse.json(
        { ok: false, error: "Não autenticado" },
        { status: 401 }
      );
    }

    // 2) Pega perfil e contexto de escola + papel
    const { data: prof, error: profErr } = await s
      .from("profiles")
      .select("role, escola_id, current_escola_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (profErr) {
      return NextResponse.json(
        { ok: false, error: profErr.message },
        { status: 400 }
      );
    }

    const role = (prof as any)?.role as string | undefined;
    let escolaFromProfile = await resolveEscolaIdForUser(s as any, user.id);
    if (!escolaFromProfile) {
      escolaFromProfile = (prof as any)?.current_escola_id || (prof as any)?.escola_id || null;
    }

    if (!escolaFromProfile) {
      return NextResponse.json(
        { ok: false, error: "Perfil não está vinculado a uma escola" },
        { status: 403 }
      );
    }
    const authz = await requireRoleInSchool({
      supabase: s as any,
      escolaId: escolaFromProfile,
      roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP],
    });
    if (authz.error) return authz.error;

    // 4) Carrega o aluno usando service role (evita bloqueios inesperados de RLS)
    const { data: aluno, error: alunoErr } = await s
      .from("alunos")
      .select("id, escola_id")
      .eq("id", alunoId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (alunoErr) {
      return NextResponse.json(
        { ok: false, error: alunoErr.message },
        { status: 400 }
      );
    }
    if (!aluno) {
      return NextResponse.json(
        { ok: false, error: "Aluno não encontrado" },
        { status: 404 }
      );
    }

    // 5) Garante que o aluno pertence à mesma escola do usuário
    const alunoEscolaId = (aluno as any).escola_id as string | null;
    if (!alunoEscolaId) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Aluno sem escola definida (escola_id nulo). Não é possível arquivar com segurança.",
        },
        { status: 400 }
      );
    }

    if (String(alunoEscolaId) !== String(escolaFromProfile)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Aluno não pertence à escola ativa do usuário",
        },
        { status: 403 }
      );
    }

    // 6) Usa service role para chamar a função `soft_delete_aluno`
    const { error: rpcError } = await s.rpc('soft_delete_aluno', {
      p_id: alunoId,
      p_deleted_by: user.id,
      p_reason: reason,
    });

    if (rpcError) {
      if (isIdentityConflict(rpcError.message)) return identityConflictResponse(s as any, alunoEscolaId, 'archive', alunoId);
      return NextResponse.json(
        { ok: false, error: rpcError.message },
        { status: 400 }
      );
    }

    // 7) Auditoria
    try {
      await recordAuditServer({
        escolaId: (aluno as any).escola_id,
        portal: 'secretaria',
        acao: 'ALUNO_ARQUIVADO',
        entity: 'aluno',
        entityId: String(alunoId),
        details: { performed_by: user.id, role }
      })
    } catch {}

    return NextResponse.json({ ok: true, mode: "soft" });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[alunos.delete] Erro inesperado:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  return POST(req, context);
}

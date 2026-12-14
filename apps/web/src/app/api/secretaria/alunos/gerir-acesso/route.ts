import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { assertPortalAccess } from "@/lib/portalAccess";
import { provisionStudentAccessForOperator, studentAccessFailureReason } from "@/lib/student-integrity/operator-access";
import { recordAuditServer } from "@/lib/audit";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";

export async function POST(req: Request) {
  try {
    const s = await supabaseServerTyped<Database>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const portalCheck = await assertPortalAccess(s as any, user.id, "secretaria");
    if (!portalCheck.ok) {
      return NextResponse.json({ ok: false, error: portalCheck.error }, { status: portalCheck.status });
    }

    const body = await req.json().catch(() => null);
    const action = body?.action;
    const alunoIds = Array.isArray(body?.alunoIds) ? [...new Set<string>(body.alunoIds.filter((id: unknown): id is string => typeof id === "string"))] : [];
    const motivo = body?.motivo || null;
    const escolaIdParam = body?.escolaId || null;

    if (alunoIds.length === 0 || (action === "reset-senha" && alunoIds.length > 50) || alunoIds.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
      return NextResponse.json({ ok: false, error: "Informe os alunos" }, { status: 400 });
    }

    const escolaId = await resolveEscolaIdForUser(s as any, user.id, escolaIdParam);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const { error: roleError } = await requireRoleInSchool({
      supabase: s as any,
      escolaId,
      roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const resultados: Array<{ id: string; status: string; data?: any; error?: string }> = [];
    if (action === "bloquear") {
      const { data: affected, error } = await s
        .from("alunos")
        .update({
          acesso_bloqueado: true,
          motivo_bloqueio: motivo || "Bloqueio manual via secretaria",
          bloqueado_em: new Date().toISOString(),
          bloqueado_por: user.id,
        })
        .in("id", alunoIds)
        .eq("escola_id", escolaId)
        .is("deleted_at", null)
        .select("id");
      if (error) throw error;
      if (affected?.length !== alunoIds.length) return NextResponse.json({ ok: false, error: "Nem todos os acessos foram bloqueados. Actualize a lista.", affected: affected?.length ?? 0 }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
    } else if (action === "restaurar") {
      // Restore portal access only. Academic status belongs to its canonical workflow.
      const { data: affected, error } = await s
        .from("alunos")
        .update({
          acesso_bloqueado: false,
          motivo_bloqueio: null,
          bloqueado_em: null,
          bloqueado_por: null,
        })
        .in("id", alunoIds)
        .eq("escola_id", escolaId)
        .is("deleted_at", null)
        .eq("status", "ativo")
        .select("id");
      if (error) throw error;
      if (affected?.length !== alunoIds.length) return NextResponse.json({ ok: false, error: "Nem todos os acessos foram restaurados. Actualize a lista e confirme a situação académica.", affected: affected?.length ?? 0 }, { status: 409, headers: { "Cache-Control": "private, no-store" } });

    } else if (action === "reset-senha") {
      // Explicit recovery; never reset blocked, archived or unbound identities.
      const { data: alunos, error: readError } = await s
        .from("alunos")
        .select("id, profile_id, usuario_auth_id, acesso_liberado, acesso_bloqueado, status")
        .in("id", alunoIds)
        .eq("escola_id", escolaId)
        .is("deleted_at", null);
      if (readError) throw readError;
      const byId = new Map((alunos ?? []).map(aluno => [aluno.id, aluno]));
      for (const id of alunoIds) {
        const aluno = byId.get(id);
        const userId = aluno?.usuario_auth_id;
        if (!aluno || !userId || userId !== aluno.profile_id || !aluno.acesso_liberado ||
            aluno.acesso_bloqueado || ["inativo","suspenso","transferido","desistente"].includes(aluno.status ?? "")) {
          resultados.push({ id, status: "error", error: "Conta indisponível para redefinição." });
          continue;
        }
        try {
          const data = await provisionStudentAccessForOperator(s, user.id, escolaId, id, true, userId);
          if (!data.login || !data.senha) throw new Error("STUDENT_PASSWORD_RESET_FAILED");
          resultados.push({ id, status: "success", data: { login: data.login, senha: data.senha } });
          await recordAuditServer({ escolaId, portal: "secretaria", acao: "ALUNO_RESET_SENHA",
            entity: "aluno", entityId: id, details: { performed_by: user.id, delivery: "print" } });
        } catch (err) {
          console.error("[student-access] recovery failed", { reason: studentAccessFailureReason(err) });
          if (!resultados.some(result => result.id === id && result.status === "success")) {
            resultados.push({ id, status: "error", error: "Não foi possível redefinir a senha." });
          }
        }
      }
      const falhas = resultados.filter(resultado => resultado.status === "error");
      return NextResponse.json(
        { ok: falhas.length === 0, resultados, error: falhas.length ? "Algumas contas não puderam ser redefinidas." : undefined },
        { status: falhas.length ? 207 : 200, headers: { "Cache-Control": "private, no-store" } }
      );
    } else {
      return NextResponse.json({ ok: false, error: "Ação inválida" }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { buildTurmaCode } from "@/lib/turma";
import type { MatriculaMassaPayload } from "~types/matricula";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { recordAuditServer } from "@/lib/audit";
import { emitirComprovanteMatricula } from "@/lib/documentos/emitirComprovanteMatricula";
import { buildPlanLimitError, checkAlunoPlanLimit } from "@/lib/plan/limits";

export async function POST(request: NextRequest) {
  const supabase = await supabaseServerTyped<Database>();
  const { data: userRes } = await supabase.auth.getUser();
  const user = userRes?.user;
  if (!user) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  let payload: MatriculaMassaPayload;
  try {
    payload = (await request.json()) as MatriculaMassaPayload;
  } catch {
    return NextResponse.json(
      { error: "JSON inválido" },
      { status: 400 }
    );
  }

  const {
    import_id,
    escola_id,
    curso_codigo,
    classe_numero,
    turno_codigo,
    turma_letra,
    ano_letivo,
    turma_id,
  } = payload;

  if (!import_id || !escola_id || !curso_codigo || !classe_numero || !turno_codigo || !turma_letra || !ano_letivo) {
    return NextResponse.json(
      { error: "Campos obrigatórios ausentes no payload" },
      { status: 400 }
    );
  }

  const resolvedEscolaId = await resolveEscolaIdForUser(supabase, user.id, escola_id);
  if (!resolvedEscolaId || resolvedEscolaId !== escola_id) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }

  const { error: roleError } = await requireRoleInSchool({
    supabase,
    escolaId: resolvedEscolaId,
    roles: ["admin", "admin_escola", "secretaria", "admin_financeiro", "staff_admin"],
  });
  if (roleError) return roleError;

  const { count: stagedCount } = await supabase
    .from("staging_alunos")
    .select("id", { count: "exact", head: true })
    .eq("import_id", import_id)
    .eq("escola_id", escola_id);

  const limitCheck = await checkAlunoPlanLimit(supabase as any, escola_id, stagedCount ?? 0);
  if (!limitCheck.ok) {
    await supabase.from('notifications').insert({
      escola_id: escola_id,
      target_role: 'super_admin',
      tipo: 'plan_limit_alunos',
      titulo: 'Limite de alunos atingido',
      mensagem: `Matrícula em massa bloqueada (${limitCheck.current}/${limitCheck.max}).`,
      link_acao: `/super-admin/escolas/${escola_id}`,
    });

    recordAuditServer({
      escolaId: escola_id,
      portal: "admin_escola",
      acao: "PLAN_LIMIT_ALUNOS",
      entity: "matriculas",
      details: limitCheck,
    }).catch(() => null);

    return NextResponse.json(buildPlanLimitError(escola_id, limitCheck), { status: 403 });
  }

  let turmaCode: string;
  try {
    turmaCode = buildTurmaCode({
      courseCode: String(curso_codigo),
      classNum: classe_numero,
      shift: turno_codigo,
      section: String(turma_letra),
    });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "TurmaCode inválido" }, { status: 400 });
  }

  const { data: target, error: targetError } = await supabase.from("turmas")
    .select("id").eq("escola_id", escola_id).eq("ano_letivo", ano_letivo).eq("turma_codigo", turmaCode).maybeSingle();
  if (targetError || !target || (turma_id && target.id !== turma_id)) {
    return NextResponse.json({ error: "Seleccione a turma oficial correspondente ao lote." }, { status: 409 });
  }
  const resolvedTurmaId = target.id;

  const { data, error } = await supabase.rpc("matricular_em_massa", {
    p_import_id: import_id,
    p_escola_id: escola_id,
    p_curso_codigo: curso_codigo,
    p_classe_numero: classe_numero,
    p_turno_codigo: turno_codigo,
    p_turma_letra: turma_letra,
    p_ano_letivo: ano_letivo,
    p_turma_id: resolvedTurmaId,
  });

  if (error) {
    return NextResponse.json({ error: "Não foi possível matricular o lote na turma." },
      { status: error.code === "42501" ? 403 : ["40001", "40P01"].includes(error.code) ? 409 : 400 });
  }

  type RpcResult = { success_count: number; error_count: number; errors: unknown };
  const result = (Array.isArray(data) && data.length ? data[0] : data) as Partial<RpcResult> | null;

  // Confirma todas as matrículas criadas para este import/turma pelo caminho canônico
  const { data: matriculasCriadas } = await supabase
    .from('matriculas')
    .select('id')
    .eq('escola_id', escola_id)
    .eq('import_id', import_id)
    .eq('turma_id', resolvedTurmaId)
    .eq('status', 'ativo').eq('ativo', true);

  const confirm_errors: Array<{ id: string; error: string }> = [];
  if (matriculasCriadas && matriculasCriadas.length > 0) {
    for (const row of matriculasCriadas) {
      const comprovanteResult = await emitirComprovanteMatricula({
        supabase,
        escolaId: escola_id,
        matriculaId: String(row.id),
        dataHoraEfetivacao: new Date().toISOString(),
        createdBy: user.id,
        audit: {
          portal: "admin_escola",
          acao: "COMPROVANTE_MATRICULA_AUTOEMITIDO",
        },
      });
      if (!comprovanteResult.ok) {
        console.warn('[matriculas/massa] comprovante não emitido:', comprovanteResult.error);
      }
    }
  }

  recordAuditServer({
    escolaId: escola_id,
    portal: "admin_escola",
    acao: "MATRICULA_MASSA",
    entity: "matriculas",
    details: {
      import_id,
      turma_id: resolvedTurmaId,
      success_count: result?.success_count ?? 0,
      error_count: result?.error_count ?? 0,
    },
  }).catch(() => null);

  return NextResponse.json({
    success_count: result?.success_count ?? 0,
    error_count: result?.error_count ?? 0,
    errors: (result?.errors as unknown[]) ?? [],
    confirm_errors,
  });
}

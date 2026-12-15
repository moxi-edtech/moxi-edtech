import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRouteClient } from "@/lib/supabase/route-client";
import { importBelongsToEscola, userHasAccessToEscola } from "../../auth-helpers";
import { priceResolutionReason } from "@/lib/setupContextualResolution";
import { resolveTabelaPreco } from "@/lib/financeiro/tabela-preco";
import { buildPlanLimitError, checkAlunoPlanLimit } from "@/lib/plan/limits";
import { dispatchSecretariaNotificacao } from "@/lib/notificacoes/dispatchSecretariaNotificacao";
import { recordAuditServer } from "@/lib/audit";

import type { Database } from "~types/supabase";
import type { ImportResult } from "~types/migracao";

export const dynamic = "force-dynamic";

type FinancePendenciaMotivo =
  | "turma_nao_encontrada"
  | "turma_inativa"
  | "matricula_pendente"
  | "pricing_ausente";

type FinancePendenciaItem = {
  codigo: FinancePendenciaMotivo;
  motivo: string;
  mensagem: string;
  aluno_id: string | null;
  aluno_nome: string | null;
  matricula_id: string | null;
  turma_id: string | null;
  turma_codigo: string | null;
};

type FinanceContextResult = {
  activeMatriculas: number;
  pendencias: FinancePendenciaItem[];
};

const pendenciaCatalogo: Record<FinancePendenciaMotivo, { motivo: string; mensagem: string }> = {
  turma_nao_encontrada: {
    motivo: "Turma não encontrada",
    mensagem: "A turma indicada não está cadastrada ou não foi reconhecida.",
  },
  turma_inativa: {
    motivo: "Turma não ativa",
    mensagem: "A turma ainda não está ativa. A coordenação precisa aprovar.",
  },
  matricula_pendente: {
    motivo: "Matrícula pendente",
    mensagem: "A matrícula ainda não foi confirmada para esta turma.",
  },
  pricing_ausente: {
    motivo: "Preço não configurado",
    mensagem: "Configure a tabela de preços para gerar o financeiro.",
  },
};

interface ImportBody {
  importId: string;
  escolaId: string;
  skipMatricula?: boolean;
  stagingRevision?: string;
  modo?: 'migracao' | 'onboarding';
  dataInicioFinanceiro?: string;
}

export async function POST(request: Request) {
  // Autentica usuário
  const routeClient = await createRouteClient();
  const { data: userRes } = await routeClient.auth.getUser();
  const authUser = userRes?.user;
  if (!authUser) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: ImportBody;
  try {
    body = await request.json();
  } catch (error) {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const { importId, escolaId } = body;
  if (!importId || !escolaId) {
    return NextResponse.json({ error: "importId e escolaId são obrigatórios" }, { status: 400 });
  }

  const skipMatricula = Boolean(body.skipMatricula);

  const supabase = routeClient as SupabaseClient<Database>;

  // Verifica acesso e pertencimento do importId
  const hasAccess = await userHasAccessToEscola(supabase, escolaId, authUser.id);
  if (!hasAccess) return NextResponse.json({ error: "Sem vínculo com a escola" }, { status: 403 });
  const sameEscola = await importBelongsToEscola(supabase, importId, escolaId);
  if (!sameEscola) return NextResponse.json({ error: "Importação não pertence à escola" }, { status: 403 });

  const { data: ledger, error: ledgerError } = await (supabase as any).from("import_migrations")
    .select("staging_revision,status").eq("id", importId).eq("escola_id", escolaId).single();
  if (ledgerError || ledger?.status !== "validado" || !ledger.staging_revision) {
    return NextResponse.json({ error: "Valide novamente a planilha antes de importar." }, { status: 409 });
  }
  if (body.stagingRevision !== ledger.staging_revision) {
    return NextResponse.json({ error: "O lote foi alterado. Revise a pré-visualização novamente." }, { status: 409 });
  }

  // The preflight returns only batch metadata. Student staging rows can be private.
  const { data: preflight, error: preflightError } = await (supabase as any)
    .rpc("student_import_preflight", {
      p_import_id: importId,
      p_escola_id: escolaId,
      p_revision: ledger.staging_revision,
    })
    .single();
  if (preflightError || !preflight?.total) {
    return NextResponse.json({ error: "Não foi possível confirmar os registos da importação." }, {
      status: preflightError?.code === "42501" ? 403 : 409,
    });
  }
  const incoming = preflight.total as number;
  const anoLetivoFromStaging = preflight.ano_letivo as number;

  const limitCheck = await checkAlunoPlanLimit(supabase, escolaId, incoming);
  if (!limitCheck.ok) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "super_admin",
      tipo: "plan_limit_alunos",
      titulo: "Limite de alunos atingido",
      mensagem: `Importação bloqueada: limite do plano atingido (${limitCheck.current}/${limitCheck.max}).`,
      link_acao: `/super-admin/escolas/${escolaId}`,
    });

    recordAuditServer({
      escolaId,
      portal: "secretaria",
      acao: "PLAN_LIMIT_ALUNOS",
      entity: "alunos",
      details: limitCheck,
    }).catch(() => null);

    return NextResponse.json(
      buildPlanLimitError(body.escolaId, limitCheck),
      { status: 403 }
    );
  }

  type ImportModo = "migracao" | "onboarding";
  const modoFinal: ImportModo = skipMatricula || body.modo === "onboarding" ? "onboarding" : "migracao";

  const dataInicioFinal = body.dataInicioFinanceiro || null;
  if (modoFinal === "migracao" && !dataInicioFinal) {
    return NextResponse.json({ error: "Seleccione o início da gestão financeira." }, { status: 400 });
  }
  if (dataInicioFinal !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(dataInicioFinal) || !Number.isFinite(Date.parse(dataInicioFinal)) || new Date(dataInicioFinal).toISOString().slice(0,10) !== dataInicioFinal)) return NextResponse.json({error:"Data de início inválida."},{status:400});

  const params = {
    p_import_id: importId,
    p_escola_id: escolaId,
    p_expected_revision: ledger.staging_revision,
    p_modo: modoFinal,
    p_data_inicio_financeiro: dataInicioFinal, // null intencional
  };

  // Usa o RPC com `as any` para contornar a incompatibilidade de tipos entre o esquema local e o remoto
  const { data, error } = await (supabase as any).rpc("execute_student_staging", params);

  if (error) {
    if (isIdentityConflict(error.message)) return identityConflictResponse(supabase as any, escolaId, "import", importId);
    if (error.message === "ACADEMIC_STRUCTURE_REVIEW_REQUIRED") return NextResponse.json({ ok: false, error: "Configure as turmas e os currículos antes de matricular, ou seleccione apenas cadastro." }, { status: 409 });
    if (error.message === "PLAN_LIMIT") return NextResponse.json({ ok: false, error: "O limite de alunos do plano foi atingido." }, { status: 403 });
    if (error.code === "42501") return NextResponse.json({ ok: false, error: "Sem permissão para importar nesta escola." }, { status: 403 });
    if (error.code === "40001" || error.code === "40P01") return NextResponse.json({ ok: false, code: "IMPORT_RETRY", error: "Outra operação alterou as identidades. Tente novamente." }, { status: 409 });
    console.error("[importar_alunos_v4] rpc error", error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  // Define o tipo de resultado esperado da RPC
  type RpcResult = {
    ok: boolean;
    imported: number;
    turmas_created: number;
    matriculas_pendentes: number;
    errors: number;
  };

  const row = Array.isArray(data) ? data[0] : data;
  const result = row as unknown as RpcResult;
  const isNum = (v: any) => typeof v === "number" && Number.isFinite(v);

  // Valida o shape da resposta da RPC, incluindo números
  if (!result || typeof result.ok !== "boolean" || !isNum(result.imported) || !isNum(result.errors)) {
    console.error("[importar_alunos_v4] resposta inesperada", { importId, data });
    return NextResponse.json({ ok: false, error: "Resposta inesperada da importação" }, { status: 500 });
  }

  // The RPC commits the final ledger state with the imported records.

  const { data: importErrors, error: importErrorsErr } = await supabase
    .from("import_errors")
    .select("id, row_number, column_name, message, raw_value")
    .eq("import_id", importId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (importErrorsErr) {
    console.error("[import_errors] read error", { importId, error: importErrorsErr });
  }

  const bloqueiosImportacao = (importErrors ?? []).map((item) => ({
    id: item.id,
    mensagem: item.message,
    row_number: item.row_number,
    column_name: item.column_name,
    raw_value: item.raw_value,
  }));

  const okImportacao = result.ok && (result.errors ?? 0) === 0;

  let financeResult: FinanceContextResult = { activeMatriculas: 0, pendencias: [] };
  let financeErrorMessage: string | null = null;
  try {
    // This function only reads pricing/enrollment context; financial writes are atomic in SQL.
    if (result.ok && result.imported > 0 && modoFinal === "migracao") financeResult = await aplicarContextoFinanceiro({
      supabase,
      escolaId,
      importId,
      anoLetivo: anoLetivoFromStaging,
      expectedImported: result.imported,
    });
  } catch (financeError) {
    console.error("[migracao/importar] Falha ao aplicar contexto financeiro:", financeError);
    financeErrorMessage = "Não foi possível confirmar o contexto financeiro. Os registos importados foram preservados.";
  }

  const pendenciasFinanceiras = financeResult.pendencias ?? [];
  // Preserve stable domain codes in the result; do not infer routing from translated labels.
  const pendenciasVisiveis = pendenciasFinanceiras;
  const pendenciasPorMotivo = pendenciasFinanceiras.reduce<Record<string, number>>((acc, item) => {
    acc[item.motivo] = (acc[item.motivo] ?? 0) + 1;
    return acc;
  }, {});

  const pendenciasTotal = pendenciasFinanceiras.length;
  const financeApplicable = result.ok && result.imported > 0 && modoFinal === "migracao";
  // The canonical import RPC has already committed. Never delete a previous
  // diagnostic or claim a successful import was rolled back when reporting fails.
  // Fresh diagnostics are inserted in one statement; existing reports require
  // explicit domain reconciliation, not destructive replacement.
  if (financeApplicable && !financeErrorMessage) {
    try {
      const { count, error: previousError } = await supabase
        .from("import_financeiro_pendencias")
        .select("id", { count: "exact", head: true })
        .eq("escola_id", escolaId)
        .eq("import_id", importId);
      if (previousError || count !== 0) {
        throw new Error("IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED");
      }
      if (pendenciasFinanceiras.length > 0) {
        const pendenciasRows = pendenciasFinanceiras.map((item) => ({
          escola_id: escolaId,
          import_id: importId,
          aluno_id: item.aluno_id,
          matricula_id: item.matricula_id,
          turma_id: item.turma_id,
          motivo: item.motivo,
          mensagem: item.mensagem,
          detalhes: { codigo: item.codigo, turma_codigo: item.turma_codigo },
        }));
        const { error: insertError } = await supabase
          .from("import_financeiro_pendencias")
          .insert(pendenciasRows);
        if (insertError) throw insertError;
      }
    } catch (error) {
      console.error("[import_financeiro_pendencias] persistence error", { importId, error });
      financeErrorMessage = "Importação preservada. Não foi possível confirmar o relatório financeiro; reveja o lote existente.";
    }
  }
  const financeState = !financeApplicable ? "not_applicable" : financeErrorMessage ? "unavailable" : "verified";
  const okFinanceiro = financeState === "verified" && pendenciasTotal === 0;

  const mensagemResumo = result.errors > 0
    ? `Importação concluída com bloqueios: ${result.imported} importados, ${result.errors} com erros.`
    : financeErrorMessage
      ? `Importação concluída: ${result.imported} importados. Estado financeiro por verificar.`
      : !financeApplicable
      ? `Importação concluída: ${result.imported} importados. Financeiro não avaliado nesta operação.`
      : pendenciasTotal > 0
      ? `Importação concluída: ${result.imported} importados, ${pendenciasTotal} com pendências financeiras.`
      : `Importação concluída: ${result.imported} importados sem pendências de contexto financeiro detectadas.`;

  try {
    await notificarRascunhosESucesso({
      supabase,
      escolaId,
      importId,
      result,
      activeMatriculas: financeState === "verified" ? financeResult.activeMatriculas : 0,
      pendenciasFinanceiras: financeState === "verified" ? pendenciasTotal : 0,
    });
  } catch (notifyError) {
    console.error("[migracao/importar] Falha ao notificar:", notifyError);
  }

  return NextResponse.json({
    ok: result.ok,
    ok_importacao: okImportacao,
    parcial: result.ok && result.imported > 0 && result.errors > 0,
    ok_financeiro: okFinanceiro,
    estado_diagnostico_financeiro: financeState,
    mensagem_resumo: mensagemResumo,
    resumo: {
      importados: result.imported,
      erros: result.errors,
      turmas_criadas: result.turmas_created ?? 0,
      matriculas_pendentes: result.matriculas_pendentes ?? 0,
      financeiro_ativo: financeState === "verified" ? financeResult.activeMatriculas : null,
      pendencias_financeiras: financeState === "verified" ? pendenciasTotal : null,
    },
    bloqueios_importacao: {
      total: result.errors ?? 0,
      itens: bloqueiosImportacao,
      relatorio_url: `/api/migracao/${importId}/erros?format=csv&escola_id=${escolaId}`,
    },
    pendencias_financeiras: {
      total: financeState === "verified" ? pendenciasTotal : null,
      por_motivo: financeState === "verified" ? pendenciasPorMotivo : {},
      itens: financeState === "verified" ? pendenciasVisiveis : [],
    },
    alertas: [
      ...(financeErrorMessage ? [financeErrorMessage] : []),
      ...(bloqueiosImportacao.map((item) => item.mensagem).filter(Boolean) as string[]),
    ],
    result,
  });
}

type SupabaseAdmin = SupabaseClient<Database>;

async function aplicarContextoFinanceiro(params: {
  supabase: SupabaseAdmin;
  escolaId: string;
  importId: string;
  anoLetivo: number;
  expectedImported: number;
}): Promise<FinanceContextResult> {
  const { supabase, escolaId, importId, anoLetivo, expectedImported } = params;

  // Read the exact batch in bounded pages. A truncated or RLS-filtered
  // diagnosis is unavailable, not proof that there are no pending items.
  const alunos: Array<{ id: string; nome: string | null; nome_completo: string | null }> = [];
  const pageSize = 200;
  for (let offset = 0; offset < expectedImported; offset += pageSize) {
    const { data, error, count } = await supabase
      .from("alunos")
      .select("id,nome,nome_completo", { count: "exact" })
      .eq("escola_id", escolaId)
      .eq("import_id", importId)
      .order("id")
      .range(offset, Math.min(offset + pageSize, expectedImported) - 1);
    if (error) throw error;
    if (count !== expectedImported || !data?.length) {
      throw new Error("IMPORT_FINANCE_BATCH_INCOMPLETE");
    }
    alunos.push(...data);
  }
  const alunoIds = alunos.map((a) => a.id);
  if (alunoIds.length !== expectedImported || new Set(alunoIds).size !== expectedImported) {
    throw new Error("IMPORT_FINANCE_BATCH_INCOMPLETE");
  }

  // Bound the URL length as well as the number of rows per request.
  const matriculas: any[] = [];
  for (let offset = 0; offset < alunoIds.length; offset += 100) {
    const { data, error, count } = await supabase
      .from("matriculas")
      .select(
        "id, aluno_id, turma_id, ano_letivo, status, ativo, turmas(id, curso_id, classe_id, status_validacao, turma_codigo, nome), alunos(nome, nome_completo)",
        { count: "exact" }
      )
      .eq("escola_id", escolaId)
      .in("aluno_id", alunoIds.slice(offset, offset + 100))
      .eq("ano_letivo", anoLetivo);
    if (error) throw error;
    if (!data || count !== data.length) throw new Error("IMPORT_FINANCE_ENROLLMENTS_INCOMPLETE");
    matriculas.push(...data);
  }

  const pricingCache = new Map<string, { valorMatricula: number; valorMensalidade: number; diaVencimento: number | null } | null>();
  const resolvePricing = async (cursoId?: string | null, classeId?: string | null) => {
    const key = `${cursoId || "null"}:${classeId || "null"}`;
    if (pricingCache.has(key)) return pricingCache.get(key);
    const { tabela } = await resolveTabelaPreco(supabase as any, {
      escolaId,
      anoLetivo,
      cursoId: cursoId || undefined,
      classeId: classeId || undefined,
      allowMensalidadeFallback: true,
    });
    // Reuse the existing pricing readiness predicate: a row alone is not proof.
    const parsed = tabela && priceResolutionReason({...tabela,propina_zero_confirmada:tabela.propina_zero_confirmada===true})===null
      ? {
          valorMatricula: Number(tabela.valor_matricula || 0),
          valorMensalidade: Number(tabela.valor_mensalidade || 0),
          diaVencimento: (tabela.dia_vencimento as any) ?? null,
        }
      : null;
    pricingCache.set(key, parsed);
    return parsed;
  };

  const pendencias: FinancePendenciaItem[] = [];

  const matriculasValidas: Array<{ id: string; aluno_id: string; turma_id: string | null; pricing: { valorMatricula: number; valorMensalidade: number; diaVencimento: number | null } }>
    = [];

  const pushPendencia = (
    m: any,
    turma: any,
    motivo: FinancePendenciaMotivo
  ) => {
    const catalogo = pendenciaCatalogo[motivo];
    const alunoNome = (m?.alunos?.nome_completo ?? m?.alunos?.nome ?? null) as string | null;
    const turmaCodigo = (turma?.turma_codigo ?? turma?.nome ?? null) as string | null;
    pendencias.push({
      codigo: motivo,
      motivo: catalogo.motivo,
      mensagem: catalogo.mensagem,
      aluno_id: m?.aluno_id ?? null,
      aluno_nome: alunoNome,
      matricula_id: m?.id ?? null,
      turma_id: m?.turma_id ?? null,
      turma_codigo: turmaCodigo,
    });
  };

  const matriculatedIds = new Set(matriculas.map((m) => m.aluno_id));
  for (const aluno of alunos) {
    if (!matriculatedIds.has(aluno.id)) {
      pushPendencia({ aluno_id: aluno.id, alunos: aluno }, null, "matricula_pendente");
    }
  }
  for (const m of matriculas) {
    const turma = (m as any).turmas as any;
    if (!turma) {
      pushPendencia(m, null, "turma_nao_encontrada");
      continue;
    }
    if (turma.status_validacao !== "ativo") {
      pushPendencia(m, turma, "turma_inativa");
      continue;
    }
    const statusMatricula = String((m as any).status || "").toLowerCase();
    const matriculaAtiva = (m as any).ativo === true;
    if (!matriculaAtiva || (statusMatricula && !["ativo", "ativa"].includes(statusMatricula))) {
      pushPendencia(m, turma, "matricula_pendente");
      continue;
    }

    const pricing = await resolvePricing(turma.curso_id, turma.classe_id);
    if (!pricing) {
      pushPendencia(m, turma, "pricing_ausente");
      continue;
    }

    matriculasValidas.push({
      id: (m as any).id,
      aluno_id: (m as any).aluno_id,
      turma_id: (m as any).turma_id,
      pricing,
    });
  }

  // Importing identities is not proof of payment or entitlement to an exemption.
  // The canonical financial reconciliation and scholarship RPCs own these writes.
  const activeMatriculasCount = matriculasValidas.length;

  return { activeMatriculas: activeMatriculasCount, pendencias };
}

async function notificarRascunhosESucesso(params: {
  supabase: SupabaseAdmin;
  escolaId: string;
  importId: string;
  result: ImportResult;
  activeMatriculas: number;
  pendenciasFinanceiras: number;
}) {
  const { supabase, escolaId, importId, result, activeMatriculas, pendenciasFinanceiras } = params;

  const { data: escolaRow } = await supabase
    .from("escolas")
    .select("slug")
    .eq("id", escolaId)
    .maybeSingle();
  const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : escolaId;

  // Notificação para Admin/Pedagógico sobre rascunhos criados
  const { data: turmasRascunho } = await supabase
    .from("turmas")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("import_id", importId)
    .eq("status_validacao", "rascunho");

  const totalRascunho = turmasRascunho?.length || 0;
  if (totalRascunho > 0) {
    await dispatchSecretariaNotificacao({
      escolaId,
      key: "IMPORTACAO_ALUNOS_CONCLUIDA",
      params: {
        total: result.imported,
        actionUrl: `/escola/${escolaParam}/secretaria/matriculas?import=${importId}`,
      },
      roles: ["secretaria", "secretaria_financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin"],
      actorRole: "secretaria",
      agrupamentoTTLHoras: 12,
    });
  }

  // Notificação para Financeiro apenas se houve alunos importados em turmas ativas (aplicada em contexto financeiro)
  if (activeMatriculas > 0) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "financeiro",
      tipo: "importacao_turmas_ativas",
      titulo: `Importação concluída: ${activeMatriculas} alunos em turmas ativas`,
      mensagem: "Clique para auditar cobranças e isenções.",
      link_acao: "/financeiro",
    });
  }

  if (pendenciasFinanceiras > 0) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "admin",
      tipo: "importacao_pendencias_financeiras",
      titulo: `Importação com ${pendenciasFinanceiras} pendências financeiras`,
      mensagem: "Há alunos sem contexto financeiro. Revise preços e turmas ativas.",
      link_acao: "/financeiro/configuracoes/precos",
    });
  }
}

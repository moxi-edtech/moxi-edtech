import { readPriorYears } from "@/lib/rematricula/prior-years";
import { authorizeBalcaoAcademicWrite, authorizeBalcaoPendingAcademicWrite } from "@/lib/academico/authorize-balcao-academic-write";
import { NextResponse } from "next/server";
import { canLinkPaidOrderToExistingEnrollment } from "@/lib/rematricula/reconciliation-existing-enrollment";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import {
  AcademicYearContextError,
  resolveAcademicYearContext,
} from "@/lib/academic-year/context";
import { resolveValorConfirmacao } from "@/lib/financeiro/resolve-confirmacao";
import { resolveRematriculaWindow } from "@/lib/secretaria/rematricula-window";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { resolveRaaProgressionForMatricula } from "@/lib/academico/raa-progression-server";
import { classifyRematriculaAcademicEligibility } from "@/lib/rematricula/eligibility";
import { resolveRematriculaDebtGate } from "@/lib/rematricula/debt-gate";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";
import { carregarCicloVidaAluno } from "@/lib/matriculas/load-student-lifecycle";
import { loadRaaBalcaoAcademicTimeline } from "@/lib/rematricula/raa-balcao-timeline-server";
import { isSourceYearStillInEarlyTrimester } from "@/lib/rematricula/raa-balcao-early-trimester";
import { authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { resolveBalcaoRematriculaTargetYear } from "@/lib/rematricula/balcao-target-year";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Matrículas que contam para o percurso do aluno. Inclui as de anos já fechados
// (transferido) porque são elas que dizem em que ano o aluno ficou.
const MATRICULA_STATUS_REAIS = [
  "ativo",
  "ativa",
  "active",
  "pendente",
  "aprovado",
  "aprovada",
  "transferido",
  "concluido",
  "concluida",
];

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const aluno_id = searchParams.get("aluno_id");
    const matricula_id = searchParams.get("matricula_id");
    const ano_letivo_id = searchParams.get("ano_letivo_id");
    const destino_turma_id = searchParams.get("destino_turma_id");
    const includeAcademicTimeline = searchParams.get("include_academic_timeline") === "1";

    if (!aluno_id || !matricula_id) {
      return NextResponse.json(
        { ok: false, error: "aluno_id e matricula_id são obrigatórios" },
        { status: 400 },
      );
    }

    const supabase = await supabaseServerTyped<any>();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json(
        { ok: false, error: "Não autenticado" },
        { status: 401 },
      );
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) {
      return NextResponse.json(
        { ok: false, error: "Escola não identificada" },
        { status: 403 },
      );
    }

    const authz = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [
        "secretaria",
        "admin_secretaria",
        "admin_secretario",
        "secretaria_financeiro",
        "admin_financeiro",
        "admin",
        "admin_escola",
        "staff_admin",
      ],
    });
    if (authz.error) return authz.error;
    const operatingProfile = await resolveSchoolOperatingProfile(supabase as any, escolaId, { bypassCache: true });
    if (operatingProfile.missing) return NextResponse.json({ ok: false, error: "Defina o perfil da escola antes de continuar.", code: "SCHOOL_PROFILE_REQUIRED" }, { status: 409 });
    const capabilities = deriveSchoolFinanceCapabilities(operatingProfile);
    const freeRenewal = !capabilities.emoluments;

    // ── Resolve academic year through the canonical context contract ──────
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: ano_letivo_id,
      operation: "READ",
    });
    // O ano seleccionado no contexto é a sessão destino do atendimento.
    // Ex.: ano=2026 corresponde a 2026/2027 conforme o calendário MED.
    // Não saltar para 2027/2028 em função de matricula.ano_letivo+1.
    const targetAnoLetivoAno = resolveBalcaoRematriculaTargetYear({
      selectedAcademicYear: Number(academicContext.anoLetivoLabel.slice(0, 4)),
    });

    // Pedidos desta sessão permanecem recuperáveis mesmo depois de a janela
    // fechar, sem criar uma nova cobrança ou associá-los a outro ano.
    const { data: rematriculaPedidosAtivos, error: pedidosAtivosError } = await supabase
      .from("servico_pedidos")
      .select("id, status, created_at, reason_code, reason_detail, valor_cobrado, contexto")
      .eq("escola_id", escolaId)
      .eq("aluno_id", aluno_id)
      .eq("servico_codigo", "SERV_REMATRICULA")
      .in("status", ["pending_payment", "granted"])
      .order("created_at", { ascending: false });
    // A leitura da cobrança é obrigatória: falhar a consulta não é
    // equivalente a "sem pagamento", pois permitiria nova cobrança indevida.
    if (pedidosAtivosError) throw pedidosAtivosError;
    const targetScope = await resolveAnoLetivoScope(supabase, escolaId, { anoLetivoId: academicContext.anoLetivoId });
    // Nunca associar o ano destino ao ID do ano de origem. Isso criava um
    // contexto contraditório (ex.: etiqueta 2027/2028, sessão real 2026/2027).
    if (!targetScope) {
      return NextResponse.json({
        ok: true,
        status: "TARGET_YEAR_NOT_CONFIGURED",
        service: null,
        debt: null,
        academic: null,
        pedido: null,
        comprovante: null,
        ano_letivo: null,
        target_ano_label: `${targetAnoLetivoAno}/${targetAnoLetivoAno + 1}`,
        destino_turma_id: null,
        reclassificacao: null,
        reconciliation: null,
        window: { configured: false, open: false },
        context: academicContext,
      });
    }
    const targetAnoLetivoId = targetScope.id;
    const targetAnoLetivoLabel = `${targetAnoLetivoAno}/${targetAnoLetivoAno + 1}`;
    const pedidosDoAno = (rematriculaPedidosAtivos ?? []).filter(
      (pedido: any) => pedido.contexto?.ano_letivo_id === targetAnoLetivoId
        || Number(pedido.contexto?.ano_letivo) === Number(targetAnoLetivoAno),
    );
    const rematriculaWindow = await resolveRematriculaWindow(supabase, escolaId, targetAnoLetivoAno);

    // ── A origem pode ser do ano anterior; a matrícula destino só nasce após o pagamento ──
    let { data: matriculaOrigem } = await supabase
      .from("matriculas")
      .select("id, ano_letivo, status, turma_id, session_id, status_fecho_origem")
      .eq("escola_id", escolaId)
      .eq("id", matricula_id)
      .eq("aluno_id", aluno_id)
      .in("status", MATRICULA_STATUS_REAIS)
      .maybeSingle();

    if (!matriculaOrigem) {
      return NextResponse.json(
        {
          ok: false,
          error: "Matrícula não encontrada ou inativa",
          code: "REMATRICULA_SOURCE_INVALID",
        },
        { status: 404 },
      );
    }
    const matriculaSelecionada = matriculaOrigem;
    if (Number(matriculaOrigem.ano_letivo ?? 0) >= targetAnoLetivoAno) {
      const { data: matriculaAnteriorPorAno } = await supabase
        .from("matriculas")
        .select("id, ano_letivo, status, turma_id, session_id, status_fecho_origem")
        .eq("escola_id", escolaId)
        .eq("aluno_id", aluno_id)
        .lt("ano_letivo", targetAnoLetivoAno)
        .in("status", MATRICULA_STATUS_REAIS)
        .order("ano_letivo", { ascending: false })
        .limit(1)
        .maybeSingle();
      // Curtume pode já apresentar a reserva de 2026 como matrícula actual.
      // A origem do atendimento continua a ser a matrícula histórica de 2025,
      // identificada pela coorte autorizada, mesmo quando não aparece na lista
      // operacional corrente do aluno.
      const { data: cohortOrigin } = matriculaAnteriorPorAno
        ? { data: null }
        : await (supabase as any)
            .from("academic_transition_cohort_members")
            .select("matricula_origem_id, cohort:academic_transition_cohorts!inner(ativo, ano_destino)")
            .eq("escola_id", escolaId)
            .eq("aluno_id", aluno_id)
            .eq("status", "elegivel")
            .eq("cohort.ativo", true)
            .eq("cohort.ano_destino", targetAnoLetivoAno)
            .limit(1)
            .maybeSingle();
      const { data: matriculaAnteriorPorCohort } = cohortOrigin?.matricula_origem_id
        ? await supabase
            .from("matriculas")
            .select("id, ano_letivo, status, turma_id, session_id, status_fecho_origem")
            .eq("escola_id", escolaId)
            .eq("aluno_id", aluno_id)
            .eq("id", cohortOrigin.matricula_origem_id)
            .maybeSingle()
        : { data: null };
      const matriculaAnterior = matriculaAnteriorPorAno ?? matriculaAnteriorPorCohort;
      if (!matriculaAnterior) {
        return NextResponse.json({
          ok: true,
          status: Number(matriculaOrigem.ano_letivo) === targetAnoLetivoAno
            ? "DESTINATION_ENROLLED" : "SOURCE_RECORD_REQUIRED",
          destino_matricula_id: Number(matriculaOrigem.ano_letivo) === targetAnoLetivoAno
            ? matriculaOrigem.id : null,
          academic_timeline: includeAcademicTimeline && Number(matriculaOrigem.ano_letivo) === targetAnoLetivoAno
            ? await loadRaaBalcaoAcademicTimeline(supabase, escolaId, matriculaOrigem) : null,
          academic_timeline_ano_letivo_ano: Number(matriculaOrigem.ano_letivo) === targetAnoLetivoAno
            ? matriculaOrigem.ano_letivo : null,
          academic: Number(matriculaOrigem.ano_letivo) === targetAnoLetivoAno ? {
            decision: null, eligible: false, code: "ACADEMIC_RESULT_PENDING",
            reason: "Matrícula ativa no ano selecionado.",
            source: {
              matricula_id: matriculaOrigem.id, turma_id: matriculaOrigem.turma_id,
              ano_letivo_id: matriculaOrigem.session_id,
              ano_letivo_ano: matriculaOrigem.ano_letivo,
              status: matriculaOrigem.status,
            },
          } : null,
          service: null,
          debt: { total: 0, count: 0 },
          pedido: null,
          comprovante: null,
          ano_letivo: { id: targetAnoLetivoId, ano: targetAnoLetivoAno, label: targetAnoLetivoLabel },
          destino_turma_id: null,
          reclassificacao: null,
          reconciliation: null,
          context: academicContext,
        });
      }
      matriculaOrigem = matriculaAnterior;
    }

    const { data: cohortMember } = await (supabase as any)
      .from("academic_transition_cohort_members")
      .select("status, cohort:academic_transition_cohorts!inner(codigo, nome, modo, ativo, ano_origem, ano_destino, expira_em)")
      .eq("escola_id", escolaId)
      .eq("matricula_origem_id", matriculaOrigem.id)
      .eq("status", "elegivel")
      .maybeSingle();
    const cohort = Array.isArray(cohortMember?.cohort) ? cohortMember.cohort[0] : cohortMember?.cohort;
    const cohortAtivo = cohort?.ativo === true
      && Number(cohort?.ano_origem) === Number(matriculaOrigem.ano_letivo)
      && Number(cohort?.ano_destino) === targetAnoLetivoAno
      && (!cohort?.expira_em || new Date(`${cohort.expira_em}T23:59:59`).getTime() >= Date.now());

    // Regra canónica: o Balcão consome a decisão do RAA. Não existe override
    // manual de "lançar notas depois". Progressão regular e inscrição
    // condicional autorizada podem avançar; estados bloqueados permanecem
    // explícitos e orientados pelo próprio RAA.
    let academicDecision: any = null;
    let academicGuidance: any = null;
    let academicDisciplineStatuses: Array<{ disciplina_id: string; status: string }> = [];
    let academicRegime: {
      nivel_ensino: string; classe_num: number | null; ano_numero: number | null;
      modulo_numero: number | null; eh_classe_exame: boolean; escala: "quantitativa_primario" | "quantitativa_secundario" | "qualitativa";
    } | null = null;
    let academicDecreto: import("@/lib/academico/raa-decreto-eligibility").RaaDecretoResult | null = null;
    let academicEligibility = classifyRematriculaAcademicEligibility(null);
    if (matriculaOrigem.turma_id) {
      try {
        const academic = await resolveRaaProgressionForMatricula(supabase, escolaId, {
          id: matriculaOrigem.id,
          aluno_id,
          turma_id: matriculaOrigem.turma_id,
        });
        academicDecision = academic.progression.decision;
        academicGuidance = academic.orientacao;
        academicDisciplineStatuses = academic.disciplinas;
        // The source-enrolment's actual RAA regime and legal findings, not the
        // destination class or any front-end guess. Never infer a decree when
        // its evaluation was unavailable.
        academicRegime = {
          nivel_ensino: academic.regime.nivel_ensino,
          classe_num: academic.regime.classe_num,
          ano_numero: academic.regime.ano_numero,
          modulo_numero: academic.regime.modulo_numero,
          eh_classe_exame: academic.regime.eh_classe_exame,
          escala: academic.regime.escala,
        };
        academicDecreto = academic.decreto;
        academicEligibility = classifyRematriculaAcademicEligibility({
          decision: academic.progression.decision,
          destino: academic.progression.destino,
          efetivacaoMatriculaBloqueada: academic.efetivacaoMatriculaBloqueada,
          disciplinaIdsPendentes: academic.progression.disciplinaIdsPendentes,
        });
      } catch (error) {
        academicEligibility = {
          eligible: false,
          code: "ACADEMIC_RESULT_PENDING",
          mode: null,
          reason: error instanceof Error
            ? error.message
            : "Não foi possível confirmar o resultado académico desta matrícula.",
          disciplinaIdsPendentes: [],
        };
      }
    }

    // A matrícula de destino pode ser a matrícula do ano que o aluno está a
    // frequentar. O seu progresso aparece sem alterar a matrícula de origem
    // que o RAA usa para autorizar a próxima operação.
    const timelineMatricula = Number(matriculaSelecionada.ano_letivo) === targetAnoLetivoAno
      ? matriculaSelecionada : matriculaOrigem;
    const academicTimeline = includeAcademicTimeline
      ? await loadRaaBalcaoAcademicTimeline(supabase, escolaId, timelineMatricula)
      : null;
    const academicTimelineAno = academicTimeline ? timelineMatricula.ano_letivo : null;

    const trimestreInicialEmCurso = await isSourceYearStillInEarlyTrimester(supabase, escolaId, matriculaOrigem);
    const { data: originYear, error: originYearError } = await supabase
      .from("anos_letivos").select("ativo")
      .eq("escola_id", escolaId).eq("id", matriculaOrigem.session_id).maybeSingle();
    if (originYearError) throw originYearError;
    // A legally closed source is read-only regardless of staff permissions.
    const sourceWritable = originYear?.ativo === true &&
      matriculaOrigem.status_fecho_origem == null &&
      ["ativo", "ativa", "active", "pendente"].includes(matriculaOrigem.status.toLowerCase());
    const canWriteSourceGrades = sourceWritable && (matriculaOrigem.status === "pendente"
      ? await authorizeBalcaoPendingAcademicWrite(supabase, escolaId, user.id)
      : await authorizeBalcaoAcademicWrite(supabase, escolaId, user.id));
    const gradePermissions = !sourceWritable
      ? { allowed: false } : canWriteSourceGrades
        ? { allowed: true } : matriculaOrigem.status === "pendente"
          ? { allowed: false } : await authorizeTurmasManage(supabase, escolaId, user.id)
          .catch(() => ({ allowed: false }));

    // A matrícula destino criada pela promoção é a matrícula operacional do
    // aluno. No Balcão ela é preservada: a operação seguinte cobra somente a
    // taxa de rematrícula, sem seleccionar nem alterar turma/classe.
    const { data: matriculaDestino } = await supabase
      .from("matriculas")
      .select("id, turma_id, status, ativo, origem_transicao_matricula_id")
      .eq("escola_id", escolaId)
      .eq("aluno_id", aluno_id)
      .eq("ano_letivo", targetAnoLetivoAno)
      .in("status", ["ativo", "ativa", "active", "pendente", "aprovado", "aprovada"])
      .limit(1)
      .maybeSingle();

    const { data: reclassificacao } = matriculaDestino
      ? await supabase
          .from("matricula_reclassificacoes")
          .select("id, tipo, status, destino_turma_id")
          .eq("escola_id", escolaId)
          .eq("matricula_id", matriculaDestino.id)
          .eq("status", "aguardando_destino")
          .maybeSingle()
      : { data: null };

    const priorYears = await readPriorYears(supabase, escolaId, aluno_id, targetAnoLetivoAno);
    const { data: mensalidadesFinanceiras, error: debtError } = await supabase
      .from("mensalidades")
      .select("status, valor_previsto, valor, valor_pago_total, data_vencimento, mes_referencia, ano_referencia")
      .eq("escola_id", escolaId)
      .eq("aluno_id", aluno_id)
      .in("matricula_id", priorYears.ids.length ? priorYears.ids : [matriculaOrigem.id]);
    if (debtError) throw debtError;
    // O bloqueio financeiro considera somente mensalidades vencidas da origem.
    // Valores futuros não impedem a confirmação da rematrícula.
    const overdueDebt = await resolveRematriculaDebtGate(supabase, escolaId, mensalidadesFinanceiras ?? [], operatingProfile);
    const mensalidadesEmAberto = overdueDebt.rows;
    const dividaTotal = overdueDebt.total;

    // ── Check service config ──────────────────────────────────────────────
    const { data: service, error: serviceError } = freeRenewal ? { data: null, error: null } : await supabase
      .from("servicos_escola")
      .select("id, codigo, nome, valor_base, ativo")
      .eq("escola_id", escolaId)
      .eq("codigo", "SERV_REMATRICULA")
      .maybeSingle();
    if (serviceError) throw serviceError;

    // A matrícula de origem nunca é uma turma de destino. Usá-la como
    // fallback fazia o estado do balcão apresentar a turma/classe antiga
    // como se já fosse a progressão concluída, sobretudo após o pagamento
    // ser validado antes da escolha da turma.
    const targetTurmaId = destino_turma_id ?? matriculaDestino?.turma_id ?? reclassificacao?.destino_turma_id ?? null;
    const { data: targetTurma } = targetTurmaId
      ? await supabase.from("turmas").select("id, nome, turma_code, turno, curso_id, classe_id, classes(nome)").eq("escola_id", escolaId).eq("id", targetTurmaId).maybeSingle()
      : { data: null };
    const targetClasse = Array.isArray((targetTurma as any)?.classes)
      ? (targetTurma as any).classes[0]
      : (targetTurma as any)?.classes;
    const targetPricing = freeRenewal ? { valor: 0, origem: "classe" as const } : await resolveValorConfirmacao(supabase, {
      escolaId,
      anoLetivo: targetAnoLetivoAno,
      cursoId: targetTurma?.curso_id,
      classeId: targetTurma?.classe_id,
      valorGlobal: service?.valor_base,
    });

    // ── Check existing pedido ─────────────────────────────────────────────
    const pedidosExistentes = rematriculaPedidosAtivos ?? [];
    const pedidoExistente = pedidosDoAno.find(
      (pedido: any) => pedido.contexto?.origem === "portal_rematricula",
    ) ?? pedidosDoAno[0] ?? (pedidosExistentes ?? []).find(
      (pedido: any) => !pedido.contexto || Object.keys(pedido.contexto).length === 0,
    );
    const pedidoLegado = Boolean(
      pedidoExistente && (!pedidoExistente.contexto || Object.keys(pedidoExistente.contexto).length === 0),
    );

    // Pedido pendente sem intent nem pagamento associado é uma operação
    // abandonada, não um pagamento em andamento.
    let pedidoTemPagamentoAssociado = false;
    let pedidoPagamentoLiquidado = false;
    if (pedidoExistente?.status === "pending_payment") {
      const { data: intents, error: intentsError } = await supabase
        .from("pagamento_intents")
        .select("id, status, reference, evidence_url")
        .eq("escola_id", escolaId)
        .eq("servico_pedido_id", pedidoExistente.id)
        .limit(1);
      const { data: pagamentos, error: pagamentosError } = await supabase
        .from("pagamentos")
        .select("id, status, meta")
        .eq("escola_id", escolaId)
        .eq("aluno_id", aluno_id)
        .limit(50);
      if (intentsError || pagamentosError) throw intentsError ?? pagamentosError;
      pedidoTemPagamentoAssociado = Boolean(
        (intents ?? []).length > 0 ||
        (pagamentos ?? []).some((pagamento: any) =>
          pagamento.meta?.pedido_id === pedidoExistente.id ||
          pagamento.meta?.servico_pedido_id === pedidoExistente.id,
        ),
      );
      const pagamentosDoPedido = (pagamentos ?? []).filter((pagamento: any) =>
        pagamento.meta?.pedido_id === pedidoExistente.id ||
        pagamento.meta?.servico_pedido_id === pedidoExistente.id,
      );
      pedidoPagamentoLiquidado = pagamentosDoPedido.some((pagamento: any) =>
        ["settled", "confirmed", "paid", "succeeded", "confirmado", "recebido", "pago"]
          .includes(String(pagamento.status ?? "").toLowerCase()),
      );
      const tentativaReiniciavel = Boolean((intents ?? []).length) && (intents ?? []).every((intent: any) =>
        String(intent.status).toLowerCase() === "draft" &&
        !String(intent.reference ?? "").trim() &&
        !String(intent.evidence_url ?? "").trim(),
      ) && pagamentosDoPedido.length === 0;
      if (tentativaReiniciavel) pedidoTemPagamentoAssociado = false;
    }

    // ── Check comprovante for granted pedido ──────────────────────────────
    let comprovanteData: { docId: string; publicId: string; printUrl: string } | null = null;
    const freeDestination = freeRenewal && !pedidoExistente && matriculaDestino?.ativo === true
      && ["ativo", "ativa", "active"].includes(String(matriculaDestino.status ?? "").toLowerCase())
      && matriculaDestino.origem_transicao_matricula_id === matriculaOrigem.id;
    if (pedidoExistente?.status === "granted" || freeDestination) {
      const { data: comprovanteDoc } = await supabase
        .from("documentos_emitidos")
        .select("id, public_id")
        .eq("escola_id", escolaId)
        .eq("tipo", "comprovante_matricula")
        .contains("dados_snapshot", { matricula_id: freeDestination ? matriculaDestino!.id : pedidoExistente?.contexto?.matricula_destino_id ?? matricula_id })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (comprovanteDoc) {
        comprovanteData = {
          docId: comprovanteDoc.id,
          publicId: comprovanteDoc.public_id,
          printUrl: `/secretaria/documentos/${comprovanteDoc.id}/comprovante-matricula/print`,
        };
      }
    }

    // ── Determine status ──────────────────────────────────────────────────
    let status = "READY";
    // A referência no pedido só comprova a progressão se corresponder à
    // matrícula de destino do próprio aluno, da própria escola e do ano alvo.
    // Nunca declarar conclusão financeira/academica a partir de uma referência
    // órfã, nem do comprovativo de uma matrícula diferente.
    const pedidoDestinoId = pedidoExistente?.contexto?.matricula_destino_id;
    const pedidoTemMatriculaDestino = Boolean(
      pedidoDestinoId && matriculaDestino?.id &&
      String(pedidoDestinoId) === String(matriculaDestino.id),
    );
    const historicoAcademicoPendente =
      pedidoExistente?.status === "granted" &&
      pedidoTemMatriculaDestino &&
      pedidoExistente?.contexto?.academic_history_pending === true;
    const comprovantePendente =
      pedidoExistente?.status === "granted" &&
      pedidoTemMatriculaDestino &&
      !historicoAcademicoPendente &&
      !comprovanteData;
    // Pagamento concedido sem matrícula destino é uma operação interrompida:
    // não pode voltar a READY nem desaparecer da operação da secretaria.
    // Mantê-la na fila de reconciliação permite escolher a turma e completar
    // a progressão sem cobrar novamente.
    const destinoConfirmado = Boolean(
      matriculaDestino?.ativo === true &&
      ["ativo", "ativa", "active"].includes(String(matriculaDestino.status ?? "").toLowerCase()),
    );
    // A granted order pointing to a reserved, inactive destination is not a
    // completed reenrollment. Surface reconciliation rather than false success.
    const pedidoConcluido = pedidoExistente?.status === "granted" && pedidoTemMatriculaDestino && destinoConfirmado;
    const pagamentoSemProgressao = pedidoExistente?.status === "granted" && !pedidoConcluido;
    // A document is never the primary next action while its destination is
    // still inactive. First activate the paid reservation, then issue papers.
    if (freeDestination) {
      status = comprovanteData ? "ALREADY_COMPLETED" : "DOCUMENT_PENDING";
    } else if (pagamentoSemProgressao) {
      status = "RECONCILIATION_REQUIRED";
    } else if (historicoAcademicoPendente) {
      status = "ACADEMIC_HISTORY_PENDING";
    } else if (comprovantePendente) {
      status = "DOCUMENT_PENDING";
    } else if (pedidoConcluido) {
      status = "ALREADY_COMPLETED";
    } else if (pedidoExistente?.status === "pending_payment") {
      status = pedidoLegado
        ? "LEGACY_REVIEW_REQUIRED"
        : pedidoPagamentoLiquidado
          ? "RECONCILIATION_REQUIRED"
        : !pedidoTemPagamentoAssociado
          ? "PENDING_ORDER_REVIEW"
        : "PAYMENT_IN_PROGRESS";
    } else if (priorYears.pending) {
      status = "ACADEMIC_PENDING";
    } else if (trimestreInicialEmCurso) {
      status = "ACADEMIC_PENDING";
    } else if (!academicEligibility.eligible) {
      status = academicEligibility.code === "ACADEMIC_RESULT_PENDING"
        ? "ACADEMIC_PENDING"
        : academicEligibility.code === "ACADEMIC_REVIEW_REQUIRED"
          ? "ACADEMIC_REVIEW_REQUIRED"
          : academicEligibility.code === "ACADEMIC_CONDITIONAL_BLOCKED"
            ? "ACADEMIC_CONDITIONAL_BLOCKED"
            : academicEligibility.code === "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
              ? "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
              : academicEligibility.code === "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                ? "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                : academicEligibility.code === "ACADEMIC_CYCLE_COMPLETED"
                  ? "ACADEMIC_CYCLE_COMPLETED"
                  : "ACADEMIC_NOT_APPROVED";
    } else if (dividaTotal > 0) {
      status = "DEBT_BLOCKED";
    } else if (!freeRenewal && (!service || !service.ativo || (targetPricing.valor <= 0 && targetPricing.origem !== "classe"))) {
      // Não mostrar CTA ativo se o wizard não puder abrir por falta do serviço.
      // Isenção explícita por classe (preço 0) continua permitida.
      status = "PRICE_NOT_CONFIGURED";
    } else if (matriculaDestino?.turma_id && !reclassificacao) {
      status = "RECONFIRMATION_REQUIRED";
    } else if (reclassificacao) {
      status = "FINALIST_PENDING";
    }

    // A paid order already pointing at an enrolled destination is not a
    // missing-class problem. This hint only exposes the existing POST path.
    const pedidoPagoComReserva = pedidoExistente?.status === "granted" &&
      pedidoTemMatriculaDestino && !destinoConfirmado &&
      Boolean(pedidoExistente?.contexto?.recibo_doc_id);
    const podeAssociarMatriculaExistente = status === "RECONCILIATION_REQUIRED" &&
      (pedidoPagoComReserva || canLinkPaidOrderToExistingEnrollment({
        requestStatus: pedidoExistente?.status,
        paymentSettled: pedidoPagamentoLiquidado,
        requestTargetYearId: pedidoExistente?.contexto?.ano_letivo_id,
        selectedTargetYearId: targetAnoLetivoId,
        requestTurmaId: pedidoExistente?.contexto?.destino_turma_id,
        existingEnrollmentId: matriculaDestino?.id,
        existingTurmaId: matriculaDestino?.turma_id,
        sourceEnrollmentId: matriculaOrigem.id,
      }));

    // ── Extract turma_id from granted pedido contexto ─────────────────────
    const pedidoTurmaId =
      pedidoExistente?.contexto?.destino_turma_id ?? undefined;

    // Estados do cartão descrevem condições operacionais, não substituem o
    // vínculo da matrícula ou a decisão oficial do histórico académico.
    const cicloVida = await carregarCicloVidaAluno(supabase, escolaId, aluno_id).catch(() => null);
    // Deliver subject names with the RAA status itself. The case list must not
    // depend on unrelated exam-session queries to render real discipline names.
    const pendentes = [...new Set(academicEligibility.disciplinaIdsPendentes)];
    const nomesPendentes: Record<string, string> = {};
    const pendenteSet = new Set(pendentes);
    // The canonical RAA resolver already identified these statuses. Do not
    // infer missing evaluations or trimesters from dates or catalog metadata.
    const estadosPendentes = Object.fromEntries(
      academicDisciplineStatuses
        .filter((item) => pendenteSet.has(item.disciplina_id))
        .map((item) => [item.disciplina_id, item.status]),
    );
    if (pendentes.length > 0 && pendentes.length <= 100) {
      const { data: catalogo, error: namesError } = await supabase
        .from("disciplinas_catalogo").select("id,nome")
        .eq("escola_id", escolaId).in("id", pendentes).limit(100);
      if (!namesError) {
        for (const disciplina of catalogo ?? []) {
          if (typeof disciplina.nome === "string" && disciplina.nome.trim()) {
            nomesPendentes[disciplina.id] = disciplina.nome.trim();
          }
        }
      }
    }
    return NextResponse.json({
      ok: true,
      status,
      cicloVida,
      academic_timeline: academicTimeline,
      academic_timeline_ano_letivo_ano: academicTimelineAno,
      academic_permissions: { can_write_grades: gradePermissions.allowed === true },
      destino_matricula_id: matriculaDestino?.id ?? null,
      recurring_tuition: capabilities.recurringTuition,
      service: freeRenewal
        ? { id: null, nome: "Rematrícula", valor_base: 0, pricing_origin: "classe" }
        : service ? {
            id: service.id,
            nome: service.nome,
            valor_base: targetPricing.valor,
            pricing_origin: targetPricing.origem,
          }
        : null,
      debt: {
        total: dividaTotal,
        count: mensalidadesEmAberto.filter((mensalidade: any) =>
          Number(mensalidade.valor_previsto ?? mensalidade.valor ?? 0) - Number(mensalidade.valor_pago_total ?? 0) > 0,
        ).length,
      },
      academic: {
        decision: academicDecision,
        eligible: academicEligibility.eligible,
        code: academicEligibility.code,
        mode: academicEligibility.mode,
        reason: academicEligibility.reason,
        disciplina_ids_pendentes: academicEligibility.disciplinaIdsPendentes,
        disciplina_names: nomesPendentes,
        disciplina_statuses: estadosPendentes,
        source: {
          matricula_id: matriculaOrigem.id,
          ano_letivo_ano: matriculaOrigem.ano_letivo,
          turma_id: matriculaOrigem.turma_id ?? null,
          ano_letivo_id: matriculaOrigem.session_id ?? null,
          status: matriculaOrigem.status,
        },
        regime: academicRegime,
        decreto: academicDecreto ? {
          decision: academicDecreto.decision,
          motivo: academicDecreto.motivo,
          baseLegal: academicDecreto.baseLegal,
          elegivelRecurso: academicDecreto.elegivelRecurso,
          exameExtraordinario: academicDecreto.exameExtraordinario,
          efetivacaoMatriculaBloqueada: academicDecreto.efetivacaoMatriculaBloqueada,
          disciplinasNegativas: academicDecreto.disciplinasNegativas,
          disciplinasPendentes: academicDecreto.disciplinasPendentes,
        } : null,
        guidance: academicGuidance,
      },
      pedido: pedidoExistente
        ? {
            id: pedidoExistente.id,
            status: pedidoExistente.status,
            created_at: pedidoExistente.created_at,
            turma_id: pedidoTurmaId,
            valor_cobrado: pedidoExistente.valor_cobrado
              ? Number(pedidoExistente.valor_cobrado)
              : undefined,
            has_payment_intent: pedidoTemPagamentoAssociado,
          }
        : null,
      reconciliation: pedidoLegado
        ? {
            can_cancel: pedidoExistente?.status === "pending_payment",
            reason: "Pedido incompleto sem ano letivo identificado",
          }
        : pedidoExistente?.reason_code === "REMATRICULA_RECONCILIATION_REQUIRED"
          ? {
              can_cancel: !pedidoPagamentoLiquidado,
              can_link_existing_enrollment: podeAssociarMatriculaExistente,
              reason: pedidoExistente.reason_detail ?? "A matrícula precisa de reconciliação",
            }
        : status === "RECONCILIATION_REQUIRED"
          ? { can_cancel: false, can_link_existing_enrollment: podeAssociarMatriculaExistente,
              reason: "Pagamento confirmado; regularizar matrícula de destino." }
        : status === "PENDING_ORDER_REVIEW"
          ? {
              can_cancel: true,
              reason: "Tentativa sem pagamento liquidado; pode ser cancelada e reiniciada no Balcão.",
            }
        : null,
      window: {
        configured: rematriculaWindow.configured,
        open: rematriculaWindow.open,
        autorizacao_individual: false,
        rematricula_fora_epoca_permitida: true,
        data_inicio: rematriculaWindow.window?.data_inicio ?? null,
        data_fim: rematriculaWindow.window?.data_fim ?? null,
      },
      comprovante: comprovanteData,
      ano_letivo: {
        id: targetAnoLetivoId,
        ano: targetAnoLetivoAno,
        label: targetAnoLetivoLabel,
      },
      destino_turma_id: targetTurmaId,
      destino_turma: targetTurma
        ? {
            id: targetTurma.id,
            nome: targetTurma.nome ?? "—",
            turno: targetTurma.turno ?? null,
            classe_nome: targetClasse?.nome ?? null,
            curso_nome: null,
            turma_codigo: targetTurma.turma_code ?? null,
            capacidade_maxima: null,
            ocupacao_atual: 0,
            session_id: null,
          }
        : null,
      reclassificacao: reclassificacao
        ? {
            id: reclassificacao.id,
            tipo: reclassificacao.tipo,
            status: reclassificacao.status,
            destino_turma_id: reclassificacao.destino_turma_id,
          }
        : null,
      cohort: cohortAtivo ? {
        codigo: cohort.codigo,
        nome: cohort.nome,
        modo: cohort.modo,
      } : null,
      context: academicContext,
    });
  } catch (error) {
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json(
        { ok: false, error: error.message, code: error.code },
        { status: error.status },
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[REMATRICULA-STATUS]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

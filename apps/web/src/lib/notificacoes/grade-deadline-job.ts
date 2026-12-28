import type { SetupGradeLaunchSnapshot } from "../setupStateContract";
import {
  academicDaysToDeadline,
  buildAcademicReport,
  reportForDireccao,
  reportForProfessor,
  professorReportForEmail,
  ACADEMIC_EMAIL_PAYLOAD_KIND,
  ACADEMIC_EMAIL_PAYLOAD_VERSION,
  type AcademicEmailPayload,
  type AcademicPautaRow,
} from "./academic-email-report";
import {
  planDirectorDigest,
  type DirectorDigestPreference,
} from "./director-digest";
import {
  planProfessorDigests,
  type ProfessorPendencia,
  type ProfessorDigestPlan,
} from "./professor-digest";
import type { DirectorNotificacaoKey } from "./directores";

/**
 * Gatilho temporal dos prazos de notas — orquestração pura.
 *
 * Consome o snapshot canónico (school_grade_progress core via contrato de
 * job, ver candidato SQL v4) e decide acções nos marcos declarados
 * 7/3/1/expirado: notificação in-app DG/DP + relatório e-mail Direcção +
 * relatório professores. O relatório da escola é agregado UMA vez por
 * execução e reutilizado por todos os destinatários — nunca recalculado
 * por professor. Gate por escola desligado por omissão; opt-in por
 * utilizador; sem facto canónico (snapshot null/sem prazo) não há acção.
 *
 * Idempotência: a chave nova inclui o periodo_id (a antiga, só com
 * trimestre, colidia no ano seguinte). Se a chave antiga já estiver
 * registada, a acção é suprimida — sem reenvio em massa na transição.
 */

export type GradeDeadlineMarco = "7d" | "3d" | "1d" | "expirado";

export function gradeDeadlineMarco(days: number | null): GradeDeadlineMarco | null {
  if (days === null || days > 7) return null;
  if (days < 0) return "expirado";
  if (days <= 1) return "1d";
  if (days <= 3) return "3d";
  return "7d";
}

export type GradeDeadlineAction =
  | {
      kind: "notificacao_directores";
      idempotencyKey: string;
      legacyIdempotencyKey: string;
      notificacaoKey: DirectorNotificacaoKey;
      agrupamentoSufixo: string;
      trimestre: number;
      diasParaPrazo: number;
      pautasPendentes: number;
      professoresFaltam: number | null;
    }
  | {
      kind: "email";
      idempotencyKey: string;
      legacyIdempotencyKey: string;
      to: string;
      recipientUserId?: string;
      previousDeadline?: ProfessorDigestPlan["previousDeadline"];
      subject: string;
      text: string;
      /** Payload estruturado; ausente = e-mail genérico legado. */
      payload?: AcademicEmailPayload;
    };

export type GradeDeadlineSchoolInput = {
  escolaId: string;
  escolaNome?: string | null;
  anoLetivoId?: string | null;
  /** Gate por escola; ausência/false = nada acontece. */
  gateEnabled: boolean;
  snapshot: SetupGradeLaunchSnapshot | null;
  directores: readonly {
    userId: string;
    email: string | null | undefined;
    preference: DirectorDigestPreference | null | undefined;
  }[];
  professores: readonly {
    professorId: string;
    userId?: string | null;
    email: string | null | undefined;
    preference: DirectorDigestPreference | null | undefined;
  }[];
  pendencias: readonly ProfessorPendencia[];
  /**
   * Todas as pautas do período (contrato v4); null/ausente = detalhe
   * indisponível, relatório só com resumo (desconhecido ≠ zero).
   */
  pautas?: readonly AcademicPautaRow[] | null;
  resumoAcademico?: unknown;
  resumoAcademicoPorProfessor?: unknown;
  alunosUnicosSemNotas?: number | null;
  alunosUnicosSemNotasPorProfessor?: Readonly<Record<string, number | null>> | null;
  prazoOriginalEm?: string | null;
  prorrogado?: boolean;
  prazoOfertaEspecifica?: boolean;
  /** Instante do snapshot; omissão = hoje Luanda. */
  dataSnapshot?: string;
  /** Chaves já registadas no log persistido (dedupe entre execuções). */
  alreadySent: ReadonlySet<string>;
  todayLuanda: string;
  weekdayLuanda: number;
  dashboardUrl?: string | null;
  professorDashboardUrl?: string | null;
};

export function planGradeDeadlineSchool(
  input: GradeDeadlineSchoolInput,
): GradeDeadlineAction[] {
  if (!input.gateEnabled) return [];
  const snapshot = input.snapshot;
  if (!snapshot) return [];
  const pending = snapshot.por_concluir + snapshot.notas_pendentes;
  const days = academicDaysToDeadline(snapshot.prazo_efectivo_em, input.todayLuanda);
  const marco = gradeDeadlineMarco(days);
  if (pending <= 0 || days === null || !marco) return [];

  const actions: GradeDeadlineAction[] = [];
  const push = (action: GradeDeadlineAction) => {
    if (!input.alreadySent.has(action.idempotencyKey)
      && !input.alreadySent.has(action.legacyIdempotencyKey)
      && !(action.kind === "email" && action.previousDeadline?.keys.some(key => input.alreadySent.has(key)))) {
      actions.push(action);
    }
  };

  const legacyNotificacaoKey =
    `notas-directores:${input.escolaId}:${snapshot.trimestre}:${marco}`;
  push({
    kind: "notificacao_directores",
    idempotencyKey: snapshot.periodo_id
      ? `notas-directores:${input.escolaId}:${snapshot.periodo_id}:${marco}`
      : legacyNotificacaoKey,
    legacyIdempotencyKey: legacyNotificacaoKey,
    notificacaoKey: marco === "expirado" ? "NOTAS_PRAZO_EXPIRADO" : "NOTAS_PRAZO_PROXIMO",
    agrupamentoSufixo: marco,
    trimestre: snapshot.trimestre,
    diasParaPrazo: days,
    pautasPendentes: pending,
    professoresFaltam: snapshot.professores_faltam,
  });

  // Relatório agregado uma vez por escola/execução.
  const report = buildAcademicReport({
    escolaId: input.escolaId,
    escolaNome: input.escolaNome,
    anoLetivoId: input.anoLetivoId,
    ano: snapshot.ano,
    periodoId: snapshot.periodo_id,
    trimestre: snapshot.trimestre,
    dataSnapshot: input.dataSnapshot ?? input.todayLuanda,
    prazoEfectivoEm: snapshot.prazo_efectivo_em,
    prazoOriginalEm: input.prazoOriginalEm,
    prorrogado: input.prorrogado,
    prazoOfertaEspecifica: input.prazoOfertaEspecifica,
    pautas: input.pautas ?? null,
    resumoAcademico: input.resumoAcademico,
    resumoAcademicoPorProfessor: input.resumoAcademicoPorProfessor,
    alunosUnicosSemNotas: input.alunosUnicosSemNotas,
    alunosUnicosSemNotasPorProfessor: input.alunosUnicosSemNotasPorProfessor,
    resumo: {
      total: snapshot.total,
      concluidas: snapshot.concluidas,
      porConcluir: snapshot.por_concluir,
      notasPendentes: snapshot.notas_pendentes,
      semAlunos: snapshot.sem_alunos,
      indisponivel: snapshot.indisponivel,
    },
    dashboardUrl: input.dashboardUrl,
  });
  const direccaoReport = reportForDireccao(report).report;
  const professorReportBase = { ...reportForProfessor(report), dashboardUrl: input.professorDashboardUrl ?? null };
  const professorById = new Map(
    report.professores.lista.map((prof) => [prof.professorId, prof]),
  );

  for (const director of input.directores) {
    if (!director.email?.trim()) continue;
    const plan = planDirectorDigest({
      gateEnabled: true,
      preference: director.preference,
      escolaId: input.escolaId,
      destinatarioId: director.userId,
      gradeLaunch: snapshot,
      todayLuanda: input.todayLuanda,
      weekdayLuanda: input.weekdayLuanda,
      dashboardUrl: input.dashboardUrl,
      pendencias: input.pendencias,
      alunosUnicosSemNotasPorProfessor: input.alunosUnicosSemNotasPorProfessor,
      turmasPorConcluir: report.detalheDisponivel && report.resumoAcademico
        ? report.resumoAcademico.turmas_resumo.total - report.resumoAcademico.turmas_resumo.concluidas : null,
      prorrogado: input.prorrogado,
      prazoOfertaEspecifica: input.prazoOfertaEspecifica,
    });
    if (plan.send && plan.idempotencyKey && plan.subject && plan.text) {
      push({
        kind: "email",
        idempotencyKey: plan.idempotencyKey,
        legacyIdempotencyKey: plan.legacyIdempotencyKey ?? plan.idempotencyKey,
        previousDeadline: plan.previousDeadline,
        to: director.email.trim(),
        recipientUserId: director.userId,
        subject: plan.subject,
        text: plan.text,
        payload: report.detalheDisponivel ? {
          kind: ACADEMIC_EMAIL_PAYLOAD_KIND,
          version: ACADEMIC_EMAIL_PAYLOAD_VERSION,
          audience: "direccao",
          to: director.email.trim(),
          recipientUserId: director.userId,
          subject: plan.subject,
          todayLuanda: input.todayLuanda,
          report: direccaoReport,
        } : undefined,
      });
    }
  }

  for (const plan of planProfessorDigests({
    gateEnabled: true,
    escolaId: input.escolaId,
    trimestre: snapshot.trimestre,
    periodoId: snapshot.periodo_id,
    todayLuanda: input.todayLuanda,
    professores: input.professores,
    pendencias: input.pendencias,
    alunosUnicosSemNotasPorProfessor: input.alunosUnicosSemNotasPorProfessor,
    turmasPorConcluirPorProfessor: Object.fromEntries(report.professores.lista.map(p => [p.professorId,
      p.resumoAcademico ? p.resumoAcademico.turmas_resumo.total - p.resumoAcademico.turmas_resumo.concluidas : null])),
  })) {
    if (plan.idempotencyKey && plan.to && plan.subject && plan.text) {
      const professor = plan.professorId
        ? professorById.get(plan.professorId) : undefined;
      const recipientUserId = input.professores.find(p => p.professorId === plan.professorId)?.userId ?? undefined;
      push({
        kind: "email",
        idempotencyKey: plan.idempotencyKey,
        legacyIdempotencyKey: plan.legacyIdempotencyKey ?? plan.idempotencyKey,
        to: plan.to,
        recipientUserId,
        previousDeadline: plan.previousDeadline,
        subject: plan.subject,
        text: plan.text,
        // Sem detalhe de pautas não se inventa agregado do professor:
        // cai para o e-mail genérico com o mesmo assunto/texto.
        payload: professor ? {
          kind: ACADEMIC_EMAIL_PAYLOAD_KIND,
          version: ACADEMIC_EMAIL_PAYLOAD_VERSION,
          audience: "professor",
          to: plan.to,
          recipientUserId,
          subject: plan.subject,
          todayLuanda: input.todayLuanda,
          report: {
            ...professorReportBase,
            alunosUnicosSemNotas: professor.alunosUnicosSemNotas ?? null,
            pautas: { total: professor.pautasAccionaveis, concluidas: professor.concluidas,
              porConcluir: professor.preenchidasPorConcluir, notasPendentes: professor.pendentes,
              semAlunos: 0, indisponivel: 0 },
          },
          professor: professorReportForEmail(professor),
        } : undefined,
      });
    }
  }

  return actions;
}


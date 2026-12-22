import { gradeLaunchDaysToDeadline } from "../assist/grade-launch";
import type { SetupGradeLaunchSnapshot } from "../setupStateContract";
import {
  planDirectorDigest,
  type DirectorDigestPreference,
} from "./director-digest";
import {
  planProfessorDigests,
  type ProfessorPendencia,
} from "./professor-digest";
import type { DirectorNotificacaoKey } from "./directores";

/**
 * Gatilho temporal dos prazos de notas — orquestração pura.
 *
 * Consome o snapshot canónico (school_grade_progress_v1 via contrato de job,
 * ver candidato SQL) e decide acções nos marcos declarados 7/3/1/expirado:
 * notificação in-app DG/DP + digest e-mail directores + digest professores.
 * Gate por escola desligado por omissão; opt-in por utilizador; chaves de
 * idempotência estáveis filtradas contra o registo persistido (alreadySent).
 * Sem facto canónico (snapshot null/sem prazo) não há acção inventada.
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
      to: string;
      subject: string;
      text: string;
    };

export type GradeDeadlineSchoolInput = {
  escolaId: string;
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
    email: string | null | undefined;
    preference: DirectorDigestPreference | null | undefined;
  }[];
  pendencias: readonly ProfessorPendencia[];
  /** Chaves já registadas no log persistido (dedupe entre execuções). */
  alreadySent: ReadonlySet<string>;
  todayLuanda: string;
  weekdayLuanda: number;
  dashboardUrl?: string | null;
};

export function planGradeDeadlineSchool(
  input: GradeDeadlineSchoolInput,
): GradeDeadlineAction[] {
  if (!input.gateEnabled) return [];
  const snapshot = input.snapshot;
  if (!snapshot) return [];
  const pending = snapshot.por_concluir + snapshot.notas_pendentes;
  const days = gradeLaunchDaysToDeadline(snapshot.prazo_efectivo_em, input.todayLuanda);
  const marco = gradeDeadlineMarco(days);
  if (pending <= 0 || days === null || !marco) return [];

  const actions: GradeDeadlineAction[] = [];
  const push = (action: GradeDeadlineAction) => {
    if (!input.alreadySent.has(action.idempotencyKey)) actions.push(action);
  };

  push({
    kind: "notificacao_directores",
    idempotencyKey:
      `notas-directores:${input.escolaId}:${snapshot.trimestre}:${marco}`,
    notificacaoKey: marco === "expirado" ? "NOTAS_PRAZO_EXPIRADO" : "NOTAS_PRAZO_PROXIMO",
    agrupamentoSufixo: marco,
    trimestre: snapshot.trimestre,
    diasParaPrazo: days,
    pautasPendentes: pending,
    professoresFaltam: snapshot.professores_faltam,
  });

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
    });
    if (plan.send && plan.idempotencyKey && plan.subject && plan.text) {
      push({
        kind: "email",
        idempotencyKey: plan.idempotencyKey,
        to: director.email.trim(),
        subject: plan.subject,
        text: plan.text,
      });
    }
  }

  for (const plan of planProfessorDigests({
    gateEnabled: true,
    escolaId: input.escolaId,
    trimestre: snapshot.trimestre,
    todayLuanda: input.todayLuanda,
    professores: input.professores,
    pendencias: input.pendencias,
  })) {
    if (plan.idempotencyKey && plan.to && plan.subject && plan.text) {
      push({
        kind: "email",
        idempotencyKey: plan.idempotencyKey,
        to: plan.to,
        subject: plan.subject,
        text: plan.text,
      });
    }
  }

  return actions;
}

import { academicDaysToDeadline, academicSubject } from "./academic-email-report";
import type { DirectorDigestPreference } from "./director-digest";

/**
 * Digest por e-mail ao professor — só as SUAS pendências de notas.
 * Mesmo plano/gate/opt-in do digest dos directores: desligado por omissão,
 * nada é enviado sem gate + opt-in + outbox (sendMail/Resend existente).
 * Esta lib só decide e constrói; o gatilho temporal é o mesmo job em falta
 * para os directores (Core/David), sem polling novo.
 *
 * Escalonamento: 7d → 3d → 1d → hoje → expirado, um e-mail
 * por professor, escola, período, prazo efectivo e marco.
 * Sem prazo real não há alerta; sem pendência não recebe; sem conta/e-mail
 * não se inventa destinatário. Sem nomes de alunos, só contagens.
 */

export type ProfessorPendencia = {
  professorId: string;
  escolaId: string;
  trimestre: number;
  /** Código/nome registado da turma (ex.: CCH-12-M-C) — nunca sozinho no e-mail. */
  turmaNome: string;
  /** Partes do nome completo, quando o snapshot as transporta. */
  turmaClasseNum?: number | null;
  turmaCursoNome?: string | null;
  turmaTurno?: string | null;
  turmaLetra?: string | null;
  disciplinaNome: string;
  professorNome?: string | null;
  /**
   * Alunos sem notas nesta pauta: alunos distintos com pelo menos um
   * componente obrigatório por lançar. null = snapshot antigo sem o dado.
   */
  alunosSemNotas?: number | null;
  /** Total de alunos da pauta, quando conhecido. */
  alunosTotal?: number | null;
  /** Componentes em falta (elegibilidade e fallback pré-SQL v2). */
  notasEmFalta: number;
  /** Prazo real (prazo_efectivo_em); null = sem alerta inventado. */
  prazoEfectivoEm: string | null;
  /** Link directo para lançar nesta pauta, quando o chamador o conhece. */
  lancarUrl?: string | null;
  /** Estado canónico; por_concluir = preenchida, falta concluir a pauta. */
  estado?: "por_concluir" | "notas_pendentes";
  componentesPrevistos?: number | null;
  componentesPreenchidos?: number | null;
  prorrogado?: boolean;
  prazoOfertaEspecifica?: boolean;
};

export type ProfessorDigestPlan = {
  send: boolean;
  reason:
    | "gate_off" | "opt_out" | "sem_email" | "sem_pendencias"
    | "sem_prazo" | "fora_da_janela" | "enviar";
  idempotencyKey: string | null;
  /** Chave antiga (sem período): se já registada, não reenviar. */
  legacyIdempotencyKey: string | null;
  professorId: string | null;
  to: string | null;
  subject: string | null;
  text: string | null;
  /** Marco do escalonamento quando envia. */
  marco: ProfessorDeadlineMarco | null;
  /** Chaves anteriores sem prazo, avaliadas por data/evidência no job. */
  previousDeadline?: { keys: string[]; effectiveDeadline: string; marco: ProfessorDeadlineMarco };
};

const TURNO_NOME: Record<string, string> = {
  M: "Manhã", MANHA: "Manhã", MANHÃ: "Manhã", MATUTINO: "Manhã",
  T: "Tarde", TARDE: "Tarde", VESPERTINO: "Tarde",
  N: "Noite", NOITE: "Noite", NOTURNO: "Noite", NOCTURNO: "Noite",
};

/**
 * Nome completo e legível da turma para e-mails:
 * «12.ª Classe · Ciências Humanas · Manhã · Turma C».
 * Sem partes estruturadas cai para o nome registado, nunca inventa.
 */
export function formatTurmaNomeCompleto(p: Pick<ProfessorPendencia,
  "turmaNome" | "turmaClasseNum" | "turmaCursoNome" | "turmaTurno" | "turmaLetra">): string {
  const letra = p.turmaLetra?.trim()
    || p.turmaNome.trim().match(/-([A-Za-z]{1,3})$/)?.[1]?.toUpperCase()
    || null;
  const turnoRaw = p.turmaTurno?.trim().toUpperCase() || null;
  const partes = [
    p.turmaClasseNum ? `${p.turmaClasseNum}.ª Classe` : null,
    p.turmaCursoNome?.trim() || null,
    turnoRaw ? (TURNO_NOME[turnoRaw] ?? null) : null,
    letra ? `Turma ${letra}` : null,
  ].filter(Boolean);
  return partes.length >= 2 ? partes.join(" · ") : p.turmaNome;
}

/** «8 alunos sem notas (de 32)» — ou fallback honesto pré-SQL v2. */
export function formatAlunosSemNotas(p: ProfessorPendencia): string {
  if (typeof p.alunosSemNotas === "number" && Number.isSafeInteger(p.alunosSemNotas)) {
    const base = `${p.alunosSemNotas} ${p.alunosSemNotas === 1 ? "aluno com notas por lançar" : "alunos com notas por lançar"}`;
    return typeof p.alunosTotal === "number" && p.alunosTotal > 0
      ? `${base} (de ${p.alunosTotal})` : base;
  }
  return "alunos com notas por lançar: por apurar";
}

export type ProfessorDeadlineMarco = "7d" | "3d" | "1d" | "hoje" | "expirado";

export function professorDeadlineMarco(days: number): ProfessorDeadlineMarco | null {
  if (days < 0) return "expirado";
  if (days === 0) return "hoje";
  if (days <= 1) return "1d";
  if (days <= 3) return "3d";
  if (days <= 7) return "7d";
  return null;
}

export function planProfessorDigest(args: {
  gateEnabled: boolean;
  preference: DirectorDigestPreference | null | undefined;
  escolaId: string;
  professorId: string;
  /** E-mail da conta do professor; ausência = não enviar, nunca inventar. */
  email: string | null | undefined;
  trimestre: number;
  /** Identidade do período para a chave nova; ausência = chave antiga. */
  periodoId?: string | null;
  alunosUnicosSemNotas?: number | null;
  turmasPorConcluir?: number | null;
  /** Pode vir misturado: filtra estritamente professor+escola+trimestre. */
  pendencias: readonly ProfessorPendencia[];
  todayLuanda: string;
}): ProfessorDigestPlan {
  const no = (reason: ProfessorDigestPlan["reason"]): ProfessorDigestPlan =>
    ({ send: false, reason, idempotencyKey: null, legacyIdempotencyKey: null, professorId: null, to: null, subject: null, text: null, marco: null });
  if (!args.gateEnabled) return no("gate_off");
  if (!args.preference?.enabled) return no("opt_out");
  const email = args.email?.trim();
  if (!email) return no("sem_email");

  const mine = args.pendencias.filter((p) =>
    p.professorId === args.professorId &&
    p.escolaId === args.escolaId &&
    p.trimestre === args.trimestre &&
    // Preenchida por concluir (notasEmFalta=0) também é pendência:
    // falta o acto de concluir a pauta.
    ((Number.isSafeInteger(p.notasEmFalta) && p.notasEmFalta > 0)
      || p.estado === "por_concluir"));
  if (mine.length === 0) return no("sem_pendencias");

  // Prazo mais próximo entre as suas pautas com prazo real.
  const daysList = mine
    .map((p) => academicDaysToDeadline(p.prazoEfectivoEm, args.todayLuanda))
    .filter((d): d is number => d !== null);
  if (daysList.length === 0) return no("sem_prazo");
  const days = Math.min(...daysList);
  const marco = professorDeadlineMarco(days);
  if (!marco) return no("fora_da_janela");
  const effectiveDeadline = mine.find(p =>
    academicDaysToDeadline(p.prazoEfectivoEm, args.todayLuanda) === days)?.prazoEfectivoEm;
  if (!effectiveDeadline) return no("sem_prazo");
  const deadlineInstant = new Date(effectiveDeadline);
  if (!Number.isFinite(deadlineInstant.getTime())) return no("sem_prazo");
  const deadlineKey = deadlineInstant.toISOString();
  // Antes deste ajuste o último dia também era identificado por "1d".
  const previousMarco = marco === "hoje" ? "1d" : marco;
  const prefix = `professor-digest:${args.escolaId}:${args.professorId}`;
  const legacyIdempotencyKey = `${prefix}:${args.trimestre}:${previousMarco}`;
  const previousPeriodKey = `${prefix}:${args.periodoId ?? args.trimestre}:${previousMarco}`;

  // Assunto deriva do prazo efectivo (antes: template fixo «em 3 dias»
  // para os marcos 7/3/1, contradizendo o corpo).
  const prazo = days < 0
    ? `O prazo terminou há ${-days} ${-days === 1 ? "dia" : "dias"}.`
    : days === 0 ? "O prazo termina hoje."
    : `Faltam ${days} ${days === 1 ? "dia" : "dias"} para o prazo.`;
  const linhas = [...mine]
    .sort((a, b) => formatTurmaNomeCompleto(a).localeCompare(formatTurmaNomeCompleto(b))
      || a.disciplinaNome.localeCompare(b.disciplinaNome))
    .map((p) => p.estado === "por_concluir"
      ? `- ${formatTurmaNomeCompleto(p)} — ${p.disciplinaNome}: preenchida, por concluir` +
        (p.lancarUrl ? `\n  Concluir pauta: ${p.lancarUrl}` : "")
      : `- ${formatTurmaNomeCompleto(p)} — ${p.disciplinaNome}: ${formatAlunosSemNotas(p)}` +
        (p.lancarUrl ? `\n  Lançar: ${p.lancarUrl}` : ""));
  const total = args.alunosUnicosSemNotas;
  const totalLabel = typeof total === "number" && Number.isSafeInteger(total) && total >= 0
    ? ` · ${total} ${total === 1 ? "aluno com notas por lançar" : "alunos com notas por lançar"}, sem repetir alunos` : "";
  return {
    send: true,
    reason: "enviar",
    idempotencyKey: `${prefix}:${args.periodoId ?? args.trimestre}:${marco}:prazo:${deadlineKey}`,
    legacyIdempotencyKey,
    previousDeadline: {
      keys: [...new Set([previousPeriodKey, legacyIdempotencyKey])],
      effectiveDeadline, marco,
    },
    professorId: args.professorId,
    to: email,
    subject: academicSubject({
      audience: "professor",
      trimestre: args.trimestre,
      pautasPorConcluir: mine.length,
      turmasPorConcluir: args.turmasPorConcluir,
      prazoEfectivoEm: effectiveDeadline,
      todayLuanda: args.todayLuanda,
      prorrogado: mine.some((p) => p.prorrogado),
      prazoOfertaEspecifica: mine.some((p) => p.prazoOfertaEspecifica),
    }),
    text: [
      `${prazo} Tem ${mine.length} ${mine.length === 1 ? "pauta" : "pautas"} por concluir` +
        `${totalLabel}:`,
      ...linhas,
      "Por pauta, conta-se cada aluno uma vez se tiver pelo menos uma nota obrigatória por lançar.",
    ].join("\n\n"),
    marco,
  };
}

/**
 * Agrupa pendências de vários professores num plano por professor.
 * Quem não tem pendência, e-mail ou opt-in fica de fora — sem excepções.
 */
export function planProfessorDigests(args: {
  gateEnabled: boolean;
  escolaId: string;
  trimestre: number;
  periodoId?: string | null;
  todayLuanda: string;
  professores: readonly {
    professorId: string;
    email: string | null | undefined;
    preference: DirectorDigestPreference | null | undefined;
  }[];
  pendencias: readonly ProfessorPendencia[];
  alunosUnicosSemNotasPorProfessor?: Readonly<Record<string, number | null>> | null;
  turmasPorConcluirPorProfessor?: Readonly<Record<string, number | null>> | null;
}): ProfessorDigestPlan[] {
  return args.professores
    .map((prof) => planProfessorDigest({
      gateEnabled: args.gateEnabled,
      preference: prof.preference,
      escolaId: args.escolaId,
      professorId: prof.professorId,
      email: prof.email,
      trimestre: args.trimestre,
      periodoId: args.periodoId,
      pendencias: args.pendencias,
      alunosUnicosSemNotas: args.alunosUnicosSemNotasPorProfessor?.[prof.professorId] ?? null,
      turmasPorConcluir: args.turmasPorConcluirPorProfessor?.[prof.professorId] ?? null,
      todayLuanda: args.todayLuanda,
    }))
    .filter((plan) => plan.send);
}


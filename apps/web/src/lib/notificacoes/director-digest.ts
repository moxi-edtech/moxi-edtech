import type { SetupGradeLaunchSnapshot } from "../setupStateContract";
import { academicDaysToDeadline, academicSubject } from "./academic-email-report";
import { formatTurmaNomeCompleto, professorDeadlineMarco, type ProfessorDigestPlan, type ProfessorPendencia } from "./professor-digest";

/**
 * Digest por e-mail aos directores — desenho gated, desligado por omissão.
 * Nada é enviado sem: gate ligado + opt-in do utilizador/escola + outbox.
 * O envio real reutiliza sendMail (Resend) via outbox existente; esta lib
 * só decide e constrói, com chave de idempotência estável por período.
 */

export type DirectorDigestCadence = "diario" | "semanal" | "alerta_prazo";

export type DirectorDigestPreference = {
  /** Opt-in explícito; ausência = não enviar. */
  enabled: boolean;
  cadence: DirectorDigestCadence;
};

export type DirectorDigestPlan = {
  send: boolean;
  reason: "gate_off" | "opt_out" | "sem_pendencias" | "fora_da_janela" | "enviar";
  idempotencyKey: string | null;
  legacyIdempotencyKey: string | null;
  previousDeadline?: ProfessorDigestPlan["previousDeadline"];
  subject: string | null;
  text: string | null;
};

export function planDirectorDigest(args: {
  gateEnabled: boolean;
  preference: DirectorDigestPreference | null | undefined;
  escolaId: string;
  destinatarioId: string;
  gradeLaunch: SetupGradeLaunchSnapshot | null | undefined;
  todayLuanda: string;
  /** Dia da semana Luanda 0=domingo..6=sábado, para cadência semanal (segunda). */
  weekdayLuanda: number;
  dashboardUrl?: string | null;
  prorrogado?: boolean;
  prazoOfertaEspecifica?: boolean;
  /** Pendências por pauta (mesmo snapshot) para nomear quem falta e onde. */
  pendencias?: readonly ProfessorPendencia[];
  alunosUnicosSemNotasPorProfessor?: Readonly<Record<string, number | null>> | null;
  turmasPorConcluir?: number | null;
}): DirectorDigestPlan {
  const no = (reason: DirectorDigestPlan["reason"]): DirectorDigestPlan =>
    ({ send: false, reason, idempotencyKey: null, legacyIdempotencyKey: null, subject: null, text: null });
  if (!args.gateEnabled) return no("gate_off");
  if (!args.preference?.enabled) return no("opt_out");
  const gl = args.gradeLaunch;
  const pending = gl ? gl.por_concluir + gl.notas_pendentes : 0;
  if (!gl || pending <= 0) return no("sem_pendencias");
  const days = academicDaysToDeadline(gl.prazo_efectivo_em, args.todayLuanda);
  const cadence = args.preference.cadence;
  if (cadence === "semanal" && args.weekdayLuanda !== 1) return no("fora_da_janela");
  if (cadence === "alerta_prazo" && (days === null || days > 7)) return no("fora_da_janela");

  // Alertas: por prazo efectivo e marco, não só por trimestre.
  // Diário/semanal mantêm a identidade por dia (não reenviar no mesmo dia).
  const deadlineMarco = days === null ? null : professorDeadlineMarco(days);
  const marco = cadence === "alerta_prazo" ? deadlineMarco : args.todayLuanda;
  if (!marco) return no("fora_da_janela");
  const prefix = `director-digest:${args.escolaId}:${args.destinatarioId}`;
  const legacyIdempotencyKey = `${prefix}:${gl.trimestre}:${cadence}:${marco}`;
  const periodKey = `${prefix}:${gl.periodo_id ?? gl.trimestre}:${cadence}:${marco}`;
  let idempotencyKey = periodKey;
  let previousDeadline: DirectorDigestPlan["previousDeadline"];
  if (cadence === "alerta_prazo") {
    const effectiveDeadline = gl.prazo_efectivo_em;
    if (!effectiveDeadline || !deadlineMarco) return no("fora_da_janela");
    const deadlineInstant = new Date(effectiveDeadline);
    if (!Number.isFinite(deadlineInstant.getTime())) return no("fora_da_janela");
    idempotencyKey = `${periodKey}:prazo:${deadlineInstant.toISOString()}`;
    previousDeadline = {
      keys: [...new Set([periodKey, legacyIdempotencyKey])],
      effectiveDeadline, marco: deadlineMarco,
    };
  }
  const prazo = days === null ? ""
    : days < 0 ? ` O prazo terminou há ${-days} ${-days === 1 ? "dia" : "dias"}.`
    : days === 0 ? " O prazo termina hoje."
    : ` Faltam ${days} ${days === 1 ? "dia" : "dias"} para o prazo.`;
  const professores = gl.professores_faltam
    ? ` ${gl.professores_faltam} ${gl.professores_faltam === 1 ? "professor por terminar" : "professores por terminar"}.`
    : "";
  // Quem falta, em que turmas e quantos alunos sem notas — agrupado por
  // professor para o e-mail não virar 275 linhas. Aluno pode repetir entre
  // pautas do mesmo professor; a soma é por pauta, declarada no texto.
  const porProfessor = new Map<string, ProfessorPendencia[]>();
  for (const pend of args.pendencias ?? []) {
    const lista = porProfessor.get(pend.professorId) ?? [];
    lista.push(pend);
    porProfessor.set(pend.professorId, lista);
  }
  const ordenados = [...porProfessor.values()]
    .sort((a, b) => ((args.alunosUnicosSemNotasPorProfessor?.[b[0].professorId] ?? -1)
        - (args.alunosUnicosSemNotasPorProfessor?.[a[0].professorId] ?? -1))
      || (b.length - a.length)
      || (a[0].professorNome ?? "").localeCompare(b[0].professorNome ?? ""));
  const restantesProfessores = Math.max(0, ordenados.length - 5);
  const detalhe = ordenados.slice(0, 5)
    .map((lista) => {
      const nome = lista[0].professorNome?.trim() || "Professor sem nome registado";
      const turmas = [...new Set(lista.map((pend) => formatTurmaNomeCompleto(pend)))];
      const turmasLabel = turmas.length <= 4
        ? turmas.join("; ")
        : `${turmas.slice(0, 4).join("; ")}; e mais ${turmas.length - 4} ${turmas.length - 4 === 1 ? "turma" : "turmas"}`;
      const alunos = args.alunosUnicosSemNotasPorProfessor?.[lista[0].professorId] ?? null;
      return `- ${nome}: ${lista.length} ${lista.length === 1 ? "pauta" : "pautas"} por concluir` +
        (alunos !== null ? `, ${alunos} ${alunos === 1 ? "aluno com notas por lançar" : "alunos com notas por lançar"}, sem repetir alunos` : "") +
        `\n  Turmas: ${turmasLabel}`;
    });
  return {
    send: true,
    reason: "enviar",
    idempotencyKey,
    legacyIdempotencyKey,
    previousDeadline,
    subject: academicSubject({
      audience: "direccao",
      trimestre: gl.trimestre,
      pautasPorConcluir: pending,
      turmasPorConcluir: args.turmasPorConcluir,
      prazoEfectivoEm: gl.prazo_efectivo_em,
      todayLuanda: args.todayLuanda,
      prorrogado: args.prorrogado,
      prazoOfertaEspecifica: args.prazoOfertaEspecifica,
    }),
    text: [
      `Conclusão das notas do ${gl.trimestre}.º trimestre: ${gl.concluidas} concluídas, ${pending} por concluir.${professores}${prazo}`,
      ...(detalhe.length ? ["Quem falta (prioritários):", ...detalhe,
        ...(restantesProfessores > 0
          ? [`E mais ${restantesProfessores} ${restantesProfessores === 1 ? "professor" : "professores"} por terminar — veja a lista completa no portal.`]
          : []),
        "Alunos com notas por lançar: alunos distintos com pelo menos uma nota obrigatória por lançar nas pautas avaliáveis."] : []),
      args.dashboardUrl ? `Ver quem falta: ${args.dashboardUrl}` : null,
    ].filter(Boolean).join("\n\n"),
  };
}


import { gradeLaunchDaysToDeadline } from "../assist/grade-launch";

/**
 * Relatório académico por e-mail (Direcção e professor) — snapshot único
 * por escola/ano/período, agregado uma vez e reutilizado por todos os
 * destinatários. Sem fórmulas de avaliação novas: os estados e contagens
 * vêm do leitor canónico (school_grade_progress core) via snapshot do job;
 * aqui só se soma o que o snapshot transporta.
 *
 * Regras de honestidade:
 * - desconhecido (null) nunca vira zero; sem denominador conhecido e > 0
 *   não há percentagem;
 * - «alunos sem notas» soma-se por pauta e é declarado como conjunto das
 *   pautas — nunca apresentado como alunos únicos da escola;
 * - notas em falta (componentes) e alunos afectados são grandezas
 *   distintas e aparecem separadas;
 * - sem nomes de alunos nem dados pessoais além do nome do professor
 *   destinatário/prioritário.
 */

export type AcademicPautaEstado =
  | "concluida"
  | "por_concluir"
  | "notas_pendentes"
  | "sem_alunos"
  | "indisponivel";

export type AcademicPautaRow = {
  professorId: string | null;
  professorNome?: string | null;
  turmaNome: string;
  turmaClasseNum?: number | null;
  turmaCursoNome?: string | null;
  turmaTurno?: string | null;
  turmaLetra?: string | null;
  disciplinaNome: string;
  estado: AcademicPautaEstado;
  /** Componentes previstos (alunos elegíveis × componentes obrigatórios). */
  componentesPrevistos: number | null;
  /** Componentes já preenchidos; null = snapshot não transporta. */
  componentesPreenchidos: number | null;
  /** Componentes em falta; null = desconhecido (nunca zero inventado). */
  notasEmFalta: number | null;
  alunosSemNotas: number | null;
  alunosTotal: number | null;
  lancarUrl?: string | null;
};

export type AcademicReportInput = {
  escolaId: string;
  escolaNome?: string | null;
  anoLetivoId?: string | null;
  ano: number;
  periodoId: string;
  trimestre: number;
  /** Instante do snapshot (ISO); a data mostrada deriva daqui. */
  dataSnapshot: string;
  prazoEfectivoEm: string | null;
  /** Prazo original (fim do período) quando conhecido. */
  prazoOriginalEm?: string | null;
  /** Trava configurada depois do fim do período. */
  prorrogado?: boolean;
  /** Há prazos específicos por oferta distintos do prazo geral. */
  prazoOfertaEspecifica?: boolean;
  /**
   * Todas as pautas do período; null = detalhe indisponível (ex.: acima
   * do tecto do snapshot antigo) — nesse caso só o resumo conta e o
   * resto é desconhecido, nunca parcial apresentado como exacto.
   */
  pautas: readonly AcademicPautaRow[] | null;
  resumo: {
    total: number;
    concluidas: number;
    porConcluir: number;
    notasPendentes: number;
    semAlunos: number;
    indisponivel: number;
  };
  dashboardUrl?: string | null;
};

export type ProfessorReportRow = {
  professorId: string;
  professorNome: string | null;
  estado: "completo" | "parcial" | "sem_progresso";
  pautasAccionaveis: number;
  concluidas: number;
  preenchidasPorConcluir: number;
  pendentes: number;
  componentesPrevistos: number | null;
  componentesPreenchidos: number | null;
  notasEmFalta: number | null;
  /** Soma por pauta (aluno pode repetir entre pautas). */
  alunosSemNotasPautas: number | null;
  pendencias: AcademicPautaRow[];
};

export type AcademicReport = {
  escolaId: string;
  escolaNome: string | null;
  anoLetivoId: string | null;
  ano: number;
  periodoId: string;
  trimestre: number;
  dataSnapshot: string;
  prazoEfectivoEm: string | null;
  prazoOriginalEm: string | null;
  prorrogado: boolean;
  prazoOfertaEspecifica: boolean;
  detalheDisponivel: boolean;
  pautas: AcademicReportInput["resumo"];
  componentes: {
    previstos: number | null;
    preenchidos: number | null;
    emFalta: number | null;
  };
  alunosSemNotasPautas: number | null;
  professores: {
    completos: number | null;
    parciais: number | null;
    semProgresso: number | null;
    lista: ProfessorReportRow[];
  };
  semResponsavel: { pautas: number | null; pendentes: number | null };
  dashboardUrl: string | null;
};

const ACCIONAVEIS: readonly AcademicPautaEstado[] = [
  "concluida", "por_concluir", "notas_pendentes",
];

/** Soma só quando todos os valores são conhecidos; senão null. */
function sumKnown(values: readonly (number | null)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null || !Number.isSafeInteger(value) || value < 0) return null;
    total += value;
  }
  return total;
}

/** Percentagem só com denominador conhecido e positivo. */
export function percentOf(part: number | null, total: number | null): number | null {
  if (part === null || total === null || total <= 0) return null;
  if (!Number.isSafeInteger(part) || !Number.isSafeInteger(total) || part < 0) return null;
  return Math.min(100, Math.round((part / total) * 100));
}

export function buildAcademicReport(input: AcademicReportInput): AcademicReport {
  const base: AcademicReport = {
    escolaId: input.escolaId,
    escolaNome: input.escolaNome?.trim() || null,
    anoLetivoId: input.anoLetivoId ?? null,
    ano: input.ano,
    periodoId: input.periodoId,
    trimestre: input.trimestre,
    dataSnapshot: input.dataSnapshot,
    prazoEfectivoEm: input.prazoEfectivoEm,
    prazoOriginalEm: input.prazoOriginalEm ?? null,
    prorrogado: input.prorrogado === true,
    prazoOfertaEspecifica: input.prazoOfertaEspecifica === true,
    detalheDisponivel: input.pautas !== null,
    pautas: input.resumo,
    componentes: { previstos: null, preenchidos: null, emFalta: null },
    alunosSemNotasPautas: null,
    professores: { completos: null, parciais: null, semProgresso: null, lista: [] },
    semResponsavel: { pautas: null, pendentes: null },
    dashboardUrl: input.dashboardUrl ?? null,
  };
  if (input.pautas === null) return base;

  const accionaveis = input.pautas.filter((p) => ACCIONAVEIS.includes(p.estado));
  // Pauta concluída não tem notas em falta por definição do contrato
  // (o núcleo devolve missing NULL); preenchidos = previstos quando
  // conhecidos. Não é zero inventado: é o estado concluída.
  const faltaDe = (p: AcademicPautaRow) =>
    p.estado === "concluida" ? 0 : p.notasEmFalta;
  const preenchidosDe = (p: AcademicPautaRow) =>
    p.estado === "concluida" && p.componentesPreenchidos === null
      ? p.componentesPrevistos : p.componentesPreenchidos;
  base.componentes = {
    previstos: sumKnown(accionaveis.map((p) => p.componentesPrevistos)),
    preenchidos: sumKnown(accionaveis.map(preenchidosDe)),
    emFalta: sumKnown(accionaveis.map(faltaDe)),
  };
  base.alunosSemNotasPautas = sumKnown(
    accionaveis.filter((p) => p.estado !== "concluida").map((p) => p.alunosSemNotas),
  );

  const semResp = input.pautas.filter((p) => p.professorId === null);
  base.semResponsavel = {
    pautas: semResp.length,
    pendentes: semResp.filter(
      (p) => p.estado === "por_concluir" || p.estado === "notas_pendentes",
    ).length,
  };

  const byProfessor = new Map<string, AcademicPautaRow[]>();
  for (const pauta of input.pautas) {
    if (pauta.professorId === null) continue;
    const lista = byProfessor.get(pauta.professorId) ?? [];
    lista.push(pauta);
    byProfessor.set(pauta.professorId, lista);
  }
  const lista: ProfessorReportRow[] = [];
  for (const [professorId, pautas] of byProfessor) {
    const acc = pautas.filter((p) => ACCIONAVEIS.includes(p.estado));
    if (acc.length === 0) continue;
    const pendencias = acc.filter((p) => p.estado !== "concluida");
    const preenchidos = sumKnown(acc.map((p) =>
      p.estado === "concluida" && p.componentesPreenchidos === null
        ? p.componentesPrevistos : p.componentesPreenchidos));
    const estado: ProfessorReportRow["estado"] = pendencias.length === 0
      ? "completo"
      : (preenchidos !== null && preenchidos > 0)
        || acc.some((p) => p.estado === "concluida" || p.estado === "por_concluir")
        ? "parcial"
        : "sem_progresso";
    lista.push({
      professorId,
      professorNome: pautas.find((p) => p.professorNome?.trim())?.professorNome?.trim() ?? null,
      estado,
      pautasAccionaveis: acc.length,
      concluidas: acc.filter((p) => p.estado === "concluida").length,
      preenchidasPorConcluir: acc.filter((p) => p.estado === "por_concluir").length,
      pendentes: acc.filter((p) => p.estado === "notas_pendentes").length,
      componentesPrevistos: sumKnown(acc.map((p) => p.componentesPrevistos)),
      componentesPreenchidos: preenchidos,
      notasEmFalta: sumKnown(acc.map((p) =>
        p.estado === "concluida" ? 0 : p.notasEmFalta)),
      alunosSemNotasPautas: sumKnown(
        pendencias.map((p) => p.alunosSemNotas),
      ),
      pendencias,
    });
  }
  // Prioridade: mais notas em falta, depois mais pautas pendentes, nome.
  lista.sort((a, b) =>
    (b.notasEmFalta ?? -1) - (a.notasEmFalta ?? -1)
    || (b.pendentes + b.preenchidasPorConcluir) - (a.pendentes + a.preenchidasPorConcluir)
    || (a.professorNome ?? "").localeCompare(b.professorNome ?? "", "pt"));
  base.professores = {
    completos: lista.filter((p) => p.estado === "completo").length,
    parciais: lista.filter((p) => p.estado === "parcial").length,
    semProgresso: lista.filter((p) => p.estado === "sem_progresso").length,
    lista,
  };
  return base;
}

/** Rótulo do prazo efectivo — assunto e corpo dizem o mesmo. */
export function prazoLabel(
  prazoEfectivoEm: string | null,
  todayLuanda: string,
  prorrogado = false,
): string {
  const days = gradeLaunchDaysToDeadline(prazoEfectivoEm, todayLuanda);
  const base = days === null ? "sem prazo definido"
    : days < 0 ? `prazo expirado há ${-days} ${-days === 1 ? "dia" : "dias"}`
    : days === 0 ? "prazo termina hoje"
    : days === 1 ? "falta 1 dia para o prazo"
    : `faltam ${days} dias para o prazo`;
  return prorrogado && days !== null && days >= 0 ? `${base} (prazo prorrogado)` : base;
}

export function academicSubject(args: {
  audience: "direccao" | "professor";
  trimestre: number;
  pautasPorConcluir: number;
  prazoEfectivoEm: string | null;
  todayLuanda: string;
  prorrogado?: boolean;
}): string {
  const pautas = `${args.pautasPorConcluir} ${args.pautasPorConcluir === 1 ? "pauta" : "pautas"} por concluir`;
  return `KLASSE — Notas do ${args.trimestre}.º trimestre: ${pautas} · ${prazoLabel(args.prazoEfectivoEm, args.todayLuanda, args.prorrogado)}`;
}

/* ------------------------------------------------------------------ */
/* Payload estruturado versionado para a outbox                        */
/* ------------------------------------------------------------------ */

export const ACADEMIC_EMAIL_PAYLOAD_KIND = "academic_email_report";
export const ACADEMIC_EMAIL_PAYLOAD_VERSION = 1;

export type AcademicEmailPayload = {
  kind: typeof ACADEMIC_EMAIL_PAYLOAD_KIND;
  version: typeof ACADEMIC_EMAIL_PAYLOAD_VERSION;
  audience: "direccao" | "professor";
  to: string;
  subject: string;
  todayLuanda: string;
  report: AcademicReport;
  /** Só professor: o seu agregado (nunca o de outro). */
  professor?: ProfessorReportRow;
};

const ALLOWED_LINK_ORIGINS = new Set([
  "https://app.klasse.ao",
  "https://www.klasse.ao",
  "https://klasse.ao",
]);

export function isAllowedAcademicLink(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && ALLOWED_LINK_ORIGINS.has(parsed.origin)
      && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCountOrNull = (v: unknown): v is number | null =>
  v === null || (Number.isSafeInteger(v) && (v as number) >= 0);
const isShortString = (v: unknown, max = 300): v is string =>
  typeof v === "string" && v.length <= max;
const isStringOrNull = (v: unknown, max = 300): v is string | null =>
  v === null || isShortString(v, max);

function validPautaRow(v: unknown): v is AcademicPautaRow {
  if (!isRecord(v)) return false;
  // Sem nomes de alunos: qualquer campo fora da allowlist invalida.
  const allowed = new Set([
    "professorId", "professorNome", "turmaNome", "turmaClasseNum",
    "turmaCursoNome", "turmaTurno", "turmaLetra", "disciplinaNome",
    "estado", "componentesPrevistos", "componentesPreenchidos",
    "notasEmFalta", "alunosSemNotas", "alunosTotal", "lancarUrl",
  ]);
  if (Object.keys(v).some((k) => !allowed.has(k))) return false;
  return isStringOrNull(v.professorId, 100)
    && isStringOrNull(v.professorNome ?? null)
    && isShortString(v.turmaNome)
    && (v.turmaClasseNum === null || v.turmaClasseNum === undefined
      || (Number.isSafeInteger(v.turmaClasseNum) && (v.turmaClasseNum as number) > 0))
    && isStringOrNull(v.turmaCursoNome ?? null)
    && isStringOrNull(v.turmaTurno ?? null, 30)
    && isStringOrNull(v.turmaLetra ?? null, 10)
    && isShortString(v.disciplinaNome)
    && ACCIONAVEIS.concat(["sem_alunos", "indisponivel"]).includes(v.estado as AcademicPautaEstado)
    && isCountOrNull(v.componentesPrevistos)
    && isCountOrNull(v.componentesPreenchidos)
    && isCountOrNull(v.notasEmFalta)
    && isCountOrNull(v.alunosSemNotas)
    && isCountOrNull(v.alunosTotal)
    && (v.lancarUrl === null || v.lancarUrl === undefined || isAllowedAcademicLink(v.lancarUrl));
}

function validProfessorRow(v: unknown): v is ProfessorReportRow {
  if (!isRecord(v)) return false;
  return isShortString(v.professorId, 100) && v.professorId.length > 0
    && isStringOrNull(v.professorNome)
    && ["completo", "parcial", "sem_progresso"].includes(v.estado as string)
    && isCountOrNull(v.pautasAccionaveis) && v.pautasAccionaveis !== null
    && isCountOrNull(v.concluidas) && v.concluidas !== null
    && isCountOrNull(v.preenchidasPorConcluir) && v.preenchidasPorConcluir !== null
    && isCountOrNull(v.pendentes) && v.pendentes !== null
    && isCountOrNull(v.componentesPrevistos)
    && isCountOrNull(v.componentesPreenchidos)
    && isCountOrNull(v.notasEmFalta)
    && isCountOrNull(v.alunosSemNotasPautas)
    && Array.isArray(v.pendencias) && v.pendencias.length <= 500
    && v.pendencias.every(validPautaRow)
    // Isolamento: pendências só do próprio professor.
    && v.pendencias.every((p) => (p as AcademicPautaRow).professorId === v.professorId);
}

function validReport(v: unknown): v is AcademicReport {
  if (!isRecord(v) || !isRecord(v.pautas) || !isRecord(v.componentes)
    || !isRecord(v.professores) || !isRecord(v.semResponsavel)) return false;
  const pautas = v.pautas;
  return isShortString(v.escolaId, 100) && (v.escolaId as string).length > 0
    && isStringOrNull(v.escolaNome)
    && isStringOrNull(v.anoLetivoId, 100)
    && Number.isSafeInteger(v.ano)
    && isShortString(v.periodoId, 100) && (v.periodoId as string).length > 0
    && Number.isSafeInteger(v.trimestre) && (v.trimestre as number) >= 1 && (v.trimestre as number) <= 3
    && isShortString(v.dataSnapshot, 40)
    && isStringOrNull(v.prazoEfectivoEm, 40)
    && isStringOrNull(v.prazoOriginalEm, 40)
    && typeof v.prorrogado === "boolean"
    && typeof v.prazoOfertaEspecifica === "boolean"
    && typeof v.detalheDisponivel === "boolean"
    && ["total", "concluidas", "porConcluir", "notasPendentes", "semAlunos", "indisponivel"]
      .every((k) => isCountOrNull(pautas[k]) && pautas[k] !== null)
    && isCountOrNull(v.componentes.previstos)
    && isCountOrNull(v.componentes.preenchidos)
    && isCountOrNull(v.componentes.emFalta)
    && isCountOrNull(v.alunosSemNotasPautas)
    && isCountOrNull(v.professores.completos)
    && isCountOrNull(v.professores.parciais)
    && isCountOrNull(v.professores.semProgresso)
    && Array.isArray(v.professores.lista) && v.professores.lista.length <= 2000
    && v.professores.lista.every(validProfessorRow)
    && isCountOrNull(v.semResponsavel.pautas)
    && isCountOrNull(v.semResponsavel.pendentes)
    && (v.dashboardUrl === null || isAllowedAcademicLink(v.dashboardUrl));
}

/**
 * Validação runtime do payload da outbox. Devolve null para payload
 * legado/genérico ou inválido — o chamador distingue pelo `kind`:
 * sem kind académico é legado; com kind e inválido é erro, nunca envio.
 */
export function parseAcademicEmailPayload(raw: unknown): AcademicEmailPayload | null {
  if (!isRecord(raw)) return null;
  if (raw.kind !== ACADEMIC_EMAIL_PAYLOAD_KIND) return null;
  if (raw.version !== ACADEMIC_EMAIL_PAYLOAD_VERSION) return null;
  if (raw.audience !== "direccao" && raw.audience !== "professor") return null;
  if (!isShortString(raw.to, 320) || !raw.to.includes("@")) return null;
  if (!isShortString(raw.subject, 300) || raw.subject.length === 0) return null;
  if (!isShortString(raw.todayLuanda, 10)
    || !/^\d{4}-\d{2}-\d{2}$/.test(raw.todayLuanda)) return null;
  if (!validReport(raw.report)) return null;
  if (raw.audience === "professor") {
    if (!validProfessorRow(raw.professor)) return null;
    // Professor nunca recebe a lista dos outros professores.
    if ((raw.report as AcademicReport).professores.lista.length > 0) return null;
  } else if (raw.professor !== undefined) {
    return null;
  }
  return raw as unknown as AcademicEmailPayload;
}

export function isAcademicEmailPayload(raw: unknown): boolean {
  return isRecord(raw) && raw.kind === ACADEMIC_EMAIL_PAYLOAD_KIND;
}

/** Cópia do relatório segura para o professor (sem lista de colegas). */
export function reportForProfessor(report: AcademicReport): AcademicReport {
  return {
    ...report,
    professores: { completos: null, parciais: null, semProgresso: null, lista: [] },
    semResponsavel: { pautas: null, pendentes: null },
    alunosSemNotasPautas: null,
    componentes: { previstos: null, preenchidos: null, emFalta: null },
  };
}

/** Direcção: só os 5 prioritários viajam no payload; resto fica no portal. */
export function reportForDireccao(report: AcademicReport): {
  report: AcademicReport;
  restantes: number;
} {
  const pendentes = report.professores.lista.filter((p) => p.estado !== "completo");
  const top = pendentes.slice(0, 5).map((p) => ({ ...p, pendencias: [] }));
  return {
    report: {
      ...report,
      professores: { ...report.professores, lista: top },
    },
    restantes: Math.max(0, pendentes.length - top.length),
  };
}

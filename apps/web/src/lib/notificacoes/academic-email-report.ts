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


/** Canonical roster aggregates. Numbers are already deduplicated in SQL. */
export type AcademicClassSummary = {
  turma_id: string;
  turma_nome: string;
  turma_classe_num: number | null;
  turma_curso_nome: string | null;
  turma_turno: string | null;
  turma_letra: string | null;
  alunos_total: number | null;
  alunos_com_avaliacao_completa: number | null;
  alunos_afectados: number | null;
  alunos_indisponiveis: number | null;
  pautas_total: number;
  pautas_concluidas: number;
  pautas_pendentes: number;
  pautas_indisponiveis: number;
  pautas_sem_alunos: number;
};
export type AcademicScopeSummary = {
  turmas_resumo: { total: number; concluidas: number; indisponiveis: number; sem_alunos: number };
  alunos_resumo: { total: number | null; com_avaliacao_completa: number | null; afectados: number | null; indisponiveis: number | null };
  pautas_resumo: { total: number; concluidas: number; pendentes: number; indisponiveis: number; sem_alunos: number };
  turmas: AcademicClassSummary[];
  /** Present only for a bounded email copy; count of all incomplete classes. */
  turmas_pendentes_total?: number;
  /** Total de turmas no mapa (inclui concluídas; sem alunos à parte), antes do tecto. */
  turmas_mapa_total?: number;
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
  /** Contagem DISTINCT de aluno_id no núcleo; nunca somar alunos por pauta. */
  alunosUnicosSemNotas?: number | null;
  alunosUnicosSemNotasPorProfessor?: Readonly<Record<string, number | null>> | null;
  resumoAcademico?: unknown;
  resumoAcademicoPorProfessor?: unknown;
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
  estado: "completo" | "parcial" | "sem_progresso" | "indeterminado";
  pautasAccionaveis: number;
  concluidas: number;
  preenchidasPorConcluir: number;
  pendentes: number;
  componentesPrevistos: number | null;
  componentesPreenchidos: number | null;
  notasEmFalta: number | null;
  /** Soma por pauta (aluno pode repetir entre pautas). */
  alunosSemNotasPautas: number | null;
  alunosUnicosSemNotas?: number | null;
  pendencias: AcademicPautaRow[];
  resumoAcademico?: AcademicScopeSummary | null;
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
  alunosUnicosSemNotas?: number | null;
  professores: {
    completos: number | null;
    parciais: number | null;
    semProgresso: number | null;
    indeterminados?: number | null;
    lista: ProfessorReportRow[];
  };
  semResponsavel: { pautas: number | null; pendentes: number | null };
  dashboardUrl: string | null;
  resumoAcademico?: AcademicScopeSummary | null;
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
  return part > total ? null : Math.round((part / total) * 100);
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
    alunosUnicosSemNotas: isCountOrNull(input.alunosUnicosSemNotas) ? input.alunosUnicosSemNotas : null,
    professores: { completos: null, parciais: null, semProgresso: null, indeterminados: null, lista: [] },
    semResponsavel: { pautas: null, pendentes: null },
    dashboardUrl: input.dashboardUrl ?? null,
    resumoAcademico: scopeMatchingReport(input.resumoAcademico,input.resumo),
  };
  if (input.pautas === null) return base;

  // Não apresentar percentagens de um subconjunto como totais da escola.
  const stateCounts = [
    ["concluida", input.resumo.concluidas], ["por_concluir", input.resumo.porConcluir],
    ["notas_pendentes", input.resumo.notasPendentes], ["sem_alunos", input.resumo.semAlunos],
    ["indisponivel", input.resumo.indisponivel],
  ] as const;
  if (input.pautas.length !== input.resumo.total ||
    stateCounts.some(([estado, count]) => input.pautas!.filter(p => p.estado === estado).length !== count)) {
    throw new Error("ACADEMIC_REPORT_DETAIL_MISMATCH");
  }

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
      : acc.some((p) => (preenchidosDe(p) ?? 0) > 0 || p.estado === "concluida" || p.estado === "por_concluir")
        ? "parcial"
        : preenchidos === null ? "indeterminado" : "sem_progresso";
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
      alunosUnicosSemNotas: isCountOrNull(input.alunosUnicosSemNotasPorProfessor?.[professorId])
        ? input.alunosUnicosSemNotasPorProfessor![professorId] : null,
      pendencias,
      resumoAcademico: isRecord(input.resumoAcademicoPorProfessor)
        ? scopeMatchingReport(input.resumoAcademicoPorProfessor[professorId],{
          total:pautas.length, concluidas:pautas.filter(p=>p.estado==="concluida").length,
          porConcluir:pautas.filter(p=>p.estado==="por_concluir").length,
          notasPendentes:pautas.filter(p=>p.estado==="notas_pendentes").length,
          semAlunos:pautas.filter(p=>p.estado==="sem_alunos").length,
          indisponivel:pautas.filter(p=>p.estado==="indisponivel").length,
        }) : null,
    });
  }
  // Prioridade: alunos distintos afectados, depois pautas por concluir, nome.
  lista.sort((a, b) =>
    (b.alunosUnicosSemNotas ?? -1) - (a.alunosUnicosSemNotas ?? -1)
    || (b.pendentes + b.preenchidasPorConcluir) - (a.pendentes + a.preenchidasPorConcluir)
    || (a.professorNome ?? "").localeCompare(b.professorNome ?? "", "pt"));
  base.professores = {
    completos: lista.filter((p) => p.estado === "completo").length,
    parciais: lista.filter((p) => p.estado === "parcial").length,
    semProgresso: lista.filter((p) => p.estado === "sem_progresso").length,
    indeterminados: lista.filter((p) => p.estado === "indeterminado").length,
    lista,
  };
  return base;
}

/** Datas de Angola; corte exclusivo às 00:00 conta como último dia útil anterior. */
export function academicDateInLuanda(value: string, exclusiveCutoff = false): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const t = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === value ? value : null;
  }
  if (!/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return null;
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(local.formatToParts(instant).map(p => [p.type, p.value]));
  const midnight = parts.hour === "00" && parts.minute === "00" && parts.second === "00" && instant % 1000 === 0;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return exclusiveCutoff && midnight
    ? new Date(Date.parse(date + "T00:00:00Z") - 86_400_000).toISOString().slice(0,10)
    : date;
}

export function academicDaysToDeadline(prazo: string | null, todayLuanda: string): number | null {
  return gradeLaunchDaysToDeadline(prazo ? academicDateInLuanda(prazo, true) : null, todayLuanda);
}

/** Rótulo do prazo efectivo — assunto e corpo dizem o mesmo. */
export function prazoLabel(
  prazoEfectivoEm: string | null,
  todayLuanda: string,
  prorrogado = false,
): string {
  const days = academicDaysToDeadline(prazoEfectivoEm, todayLuanda);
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
  turmasPorConcluir?: number | null;
  prazoEfectivoEm: string | null;
  todayLuanda: string;
  prorrogado?: boolean;
  prazoOfertaEspecifica?: boolean;
}): string {
  const pendencias = typeof args.turmasPorConcluir === "number" && Number.isSafeInteger(args.turmasPorConcluir) && args.turmasPorConcluir >= 0
    ? `${args.turmasPorConcluir} ${args.turmasPorConcluir === 1 ? "turma" : "turmas"} por concluir`
    : `${args.pautasPorConcluir} ${args.pautasPorConcluir === 1 ? "pauta" : "pautas"} por concluir`;
  return `KLASSE — Notas do ${args.trimestre}.º trimestre: ${pendencias} · ${prazoLabel(args.prazoEfectivoEm, args.todayLuanda, args.prorrogado)}`
    + (args.prazoOfertaEspecifica ? " (prazo geral da escola)" : "");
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
  /** Vínculo do destinatário confirmado pelo planeador, exigido pelo escritor da outbox. */
  recipientUserId?: string;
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
const hasOnlyKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every(k => keys.includes(k));
const isCountOrNull = (v: unknown): v is number | null =>
  v === null || (Number.isSafeInteger(v) && (v as number) >= 0);
const isShortString = (v: unknown, max = 300): v is string =>
  typeof v === "string" && v.length <= max;
const isStringOrNull = (v: unknown, max = 300): v is string | null =>
  v === null || isShortString(v, max);


const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
function validStudentCounts(total: unknown, complete: unknown, affected: unknown, unavailable: unknown): boolean {
  return [total, complete, affected, unavailable].every(v => v === null)
    || (count(total) && count(complete) && count(affected) && count(unavailable)
      && complete + affected + unavailable === total);
}
function validScope(v: unknown, email = false): v is AcademicScopeSummary {
  if (!isRecord(v) || !hasOnlyKeys(v, ["turmas_resumo","alunos_resumo","pautas_resumo","turmas","turmas_pendentes_total","turmas_mapa_total"])
    || !isRecord(v.turmas_resumo) || !isRecord(v.alunos_resumo) || !isRecord(v.pautas_resumo)
    || !Array.isArray(v.turmas) || v.turmas.length > (email ? 50 : 5000)) return false;
  const t=v.turmas_resumo, a=v.alunos_resumo, p=v.pautas_resumo;
  if (!hasOnlyKeys(t, ["total","concluidas","indisponiveis","sem_alunos"])
    || !count(t.total) || !count(t.concluidas) || !count(t.indisponiveis) || !count(t.sem_alunos)
    || t.concluidas + t.indisponiveis > t.total
    || !hasOnlyKeys(a, ["total","com_avaliacao_completa","afectados","indisponiveis"])
    || !validStudentCounts(a.total,a.com_avaliacao_completa,a.afectados,a.indisponiveis)
    || !hasOnlyKeys(p, ["total","concluidas","pendentes","indisponiveis","sem_alunos"])
    || !count(p.total) || !count(p.concluidas) || !count(p.pendentes) || !count(p.indisponiveis) || !count(p.sem_alunos)
    || p.concluidas+p.pendentes+p.indisponiveis+p.sem_alunos !== p.total) return false;
  const ids=new Set<string>();
  for (const raw of v.turmas) {
    if (!isRecord(raw) || !hasOnlyKeys(raw, ["turma_id","turma_nome","turma_classe_num","turma_curso_nome","turma_turno","turma_letra",
      "alunos_total","alunos_com_avaliacao_completa","alunos_afectados","alunos_indisponiveis",
      "pautas_total","pautas_concluidas","pautas_pendentes","pautas_indisponiveis","pautas_sem_alunos"])
      || !isShortString(raw.turma_id,100) || !raw.turma_id || ids.has(raw.turma_id)
      || !isShortString(raw.turma_nome) || !(raw.turma_classe_num === null || count(raw.turma_classe_num))
      || !isStringOrNull(raw.turma_curso_nome) || !isStringOrNull(raw.turma_turno,30) || !isStringOrNull(raw.turma_letra,10)
      || !validStudentCounts(raw.alunos_total,raw.alunos_com_avaliacao_completa,raw.alunos_afectados,raw.alunos_indisponiveis)
      || !count(raw.pautas_total) || !count(raw.pautas_concluidas) || !count(raw.pautas_pendentes) || !count(raw.pautas_indisponiveis) || !count(raw.pautas_sem_alunos)
      || raw.pautas_concluidas+raw.pautas_pendentes+raw.pautas_indisponiveis+raw.pautas_sem_alunos !== raw.pautas_total) return false;
    // Payload anterior ao mapa transportava apenas turmas pendentes.
    if (email && v.turmas_mapa_total===undefined && raw.pautas_pendentes+raw.pautas_indisponiveis===0) return false;
    ids.add(raw.turma_id);
  }
  const rows = v.turmas as AcademicClassSummary[];
  const sum = (key: "pautas_total"|"pautas_concluidas"|"pautas_pendentes"|"pautas_indisponiveis"|"pautas_sem_alunos") =>
    rows.reduce((acc,c)=>acc+c[key],0);
  const nonempty = rows.filter(c=>c.pautas_total>c.pautas_sem_alunos);
  if (email) {
    const pending=nonempty.filter(c=>c.pautas_pendentes+c.pautas_indisponiveis>0).length;
    const concluded=nonempty.length-pending;
    return count(v.turmas_pendentes_total) && v.turmas_pendentes_total===t.total-t.concluidas
      && pending<=v.turmas_pendentes_total && concluded<=t.concluidas
      && rows.length-nonempty.length<=t.sem_alunos
      && (v.turmas_mapa_total===undefined ? rows.length<=v.turmas_pendentes_total
        : count(v.turmas_mapa_total) && v.turmas_mapa_total===t.total && rows.length<=v.turmas_mapa_total && rows.length===nonempty.length)
      && sum("pautas_total")<=p.total && sum("pautas_concluidas")<=p.concluidas && sum("pautas_sem_alunos")<=p.sem_alunos
      && sum("pautas_pendentes")<=p.pendentes && sum("pautas_indisponiveis")<=p.indisponiveis;
  }
  return v.turmas_pendentes_total===undefined && v.turmas_mapa_total===undefined && nonempty.length===t.total && rows.length-nonempty.length===t.sem_alunos
    && nonempty.filter(c=>c.pautas_pendentes+c.pautas_indisponiveis===0).length===t.concluidas
    && nonempty.filter(c=>c.pautas_indisponiveis>0).length===t.indisponiveis
    && sum("pautas_total")===p.total && sum("pautas_concluidas")===p.concluidas
    && sum("pautas_pendentes")===p.pendentes && sum("pautas_indisponiveis")===p.indisponiveis
    && sum("pautas_sem_alunos")===p.sem_alunos;
}
function validatedScope(v: unknown): AcademicScopeSummary | null {
  return validScope(v) ? v : null;
}
function scopeMatchingReport(v: unknown, resumo: AcademicReportInput["resumo"]): AcademicScopeSummary | null {
  const scope=validatedScope(v);
  if (!scope) return null;
  const p=scope.pautas_resumo;
  return p.total===resumo.total && p.concluidas===resumo.concluidas
    && p.pendentes===resumo.porConcluir+resumo.notasPendentes
    && p.sem_alunos===resumo.semAlunos && p.indisponiveis===resumo.indisponivel ? scope : null;
}
function scopeForEmail(scope: AcademicScopeSummary | null | undefined): AcademicScopeSummary | null {
  if (!scope) return null;
  const rowPriority=(c:AcademicClassSummary)=>c.pautas_pendentes+c.pautas_indisponiveis>0 ? 0
    : c.pautas_total>c.pautas_sem_alunos ? 1 : 2;
  const ordered=scope.turmas.filter(c=>c.pautas_total>c.pautas_sem_alunos).sort((a,b)=>
    rowPriority(a)-rowPriority(b)
    || (b.alunos_afectados??-1)-(a.alunos_afectados??-1)
    || b.pautas_pendentes-a.pautas_pendentes
    || b.pautas_indisponiveis-a.pautas_indisponiveis
    || a.turma_nome.localeCompare(b.turma_nome,"pt"));
  return { ...scope, turmas: ordered.slice(0,50),
    turmas_pendentes_total: scope.turmas_resumo.total-scope.turmas_resumo.concluidas,
    turmas_mapa_total: scope.turmas_resumo.total };
}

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
  if (!isRecord(v) || !hasOnlyKeys(v, [
    "professorId","professorNome","estado","pautasAccionaveis","concluidas",
    "preenchidasPorConcluir","pendentes","componentesPrevistos","componentesPreenchidos",
    "notasEmFalta","alunosSemNotasPautas","alunosUnicosSemNotas","pendencias","resumoAcademico",
  ])) return false;
  return isShortString(v.professorId, 100) && v.professorId.length > 0
    && isStringOrNull(v.professorNome)
    && ["completo", "parcial", "sem_progresso", "indeterminado"].includes(v.estado as string)
    && isCountOrNull(v.pautasAccionaveis) && v.pautasAccionaveis !== null
    && isCountOrNull(v.concluidas) && v.concluidas !== null
    && isCountOrNull(v.preenchidasPorConcluir) && v.preenchidasPorConcluir !== null
    && isCountOrNull(v.pendentes) && v.pendentes !== null
    && isCountOrNull(v.componentesPrevistos)
    && isCountOrNull(v.componentesPreenchidos)
    && isCountOrNull(v.notasEmFalta)
    && isCountOrNull(v.alunosSemNotasPautas)
    && (v.alunosUnicosSemNotas === undefined || isCountOrNull(v.alunosUnicosSemNotas))
    && (v.resumoAcademico == null || (validScope(v.resumoAcademico, true)
      && v.resumoAcademico.pautas_resumo.concluidas===v.concluidas
      && v.resumoAcademico.pautas_resumo.pendentes===Number(v.pendentes)+Number(v.preenchidasPorConcluir)
      && v.resumoAcademico.pautas_resumo.concluidas+v.resumoAcademico.pautas_resumo.pendentes===v.pautasAccionaveis))
    && Array.isArray(v.pendencias) && v.pendencias.length <= 500
    && v.pendencias.every(validPautaRow)
    // Isolamento: pendências só do próprio professor.
    && v.pendencias.every((p) => (p as AcademicPautaRow).professorId === v.professorId);
}

function validReport(v: unknown): v is AcademicReport {
  if (!isRecord(v) || !isRecord(v.pautas) || !isRecord(v.componentes)
    || !isRecord(v.professores) || !isRecord(v.semResponsavel)) return false;
  if (!hasOnlyKeys(v, ["escolaId","escolaNome","anoLetivoId","ano","periodoId","trimestre","dataSnapshot",
    "prazoEfectivoEm","prazoOriginalEm","prorrogado","prazoOfertaEspecifica","detalheDisponivel","pautas",
    "componentes","alunosSemNotasPautas","alunosUnicosSemNotas","professores","semResponsavel","dashboardUrl","resumoAcademico"])
    || !hasOnlyKeys(v.pautas, ["total","concluidas","porConcluir","notasPendentes","semAlunos","indisponivel"])
    || !hasOnlyKeys(v.componentes, ["previstos","preenchidos","emFalta"])
    || !hasOnlyKeys(v.professores, ["completos","parciais","semProgresso","indeterminados","lista"])
    || !hasOnlyKeys(v.semResponsavel, ["pautas","pendentes"])) return false;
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
    && (v.alunosUnicosSemNotas === undefined || isCountOrNull(v.alunosUnicosSemNotas))
    && (v.resumoAcademico == null || (validScope(v.resumoAcademico, true)
      && v.resumoAcademico.pautas_resumo.total===pautas.total
      && v.resumoAcademico.pautas_resumo.concluidas===pautas.concluidas
      && v.resumoAcademico.pautas_resumo.pendentes===Number(pautas.porConcluir)+Number(pautas.notasPendentes)
      && v.resumoAcademico.pautas_resumo.sem_alunos===pautas.semAlunos
      && v.resumoAcademico.pautas_resumo.indisponiveis===pautas.indisponivel))
    && isCountOrNull(v.professores.completos)
    && isCountOrNull(v.professores.parciais)
    && isCountOrNull(v.professores.semProgresso)
    && (v.professores.indeterminados === undefined || isCountOrNull(v.professores.indeterminados))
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
  if (!isRecord(raw) || !hasOnlyKeys(raw, ["kind","version","audience","to","recipientUserId","subject","todayLuanda","report","professor"])) return null;
  if (raw.kind !== ACADEMIC_EMAIL_PAYLOAD_KIND) return null;
  if (raw.version !== ACADEMIC_EMAIL_PAYLOAD_VERSION) return null;
  if (raw.audience !== "direccao" && raw.audience !== "professor") return null;
  if (!isShortString(raw.to, 320) || !/^[^\s,@;<>]+@[^\s,@;<>]+\.[^\s,@;<>]+$/.test(raw.to)) return null;
  if (!isShortString(raw.subject, 300) || raw.subject.length === 0 || /[\r\n]/.test(raw.subject)) return null;
  if (!isShortString(raw.todayLuanda, 10)
    || !/^\d{4}-\d{2}-\d{2}$/.test(raw.todayLuanda)) return null;
  if (raw.recipientUserId !== undefined && (!isShortString(raw.recipientUserId, 100) || !raw.recipientUserId.trim())) return null;
  if (!validReport(raw.report)) return null;
  if (raw.audience === "professor") {
    if (!validProfessorRow(raw.professor)) return null;
    // Professor nunca recebe a lista dos outros professores.
    if ((raw.report as AcademicReport).professores.lista.length > 0
      || (raw.report as AcademicReport).resumoAcademico != null) return null;
  } else if (raw.professor !== undefined
    || (raw.report as AcademicReport).professores.lista.length > 5
    || (raw.report as AcademicReport).professores.lista.some(p => p.pendencias.length !== 0 || p.resumoAcademico != null)) {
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
    professores: { completos: null, parciais: null, semProgresso: null, indeterminados: null, lista: [] },
    semResponsavel: { pautas: null, pendentes: null },
    alunosSemNotasPautas: null,
    alunosUnicosSemNotas: null,
    resumoAcademico: null,
    componentes: { previstos: null, preenchidos: null, emFalta: null },
  };
}

/** O destinatário vê apenas alunos e pautas. Componentes não saem no payload. */
export function professorReportForEmail(row: ProfessorReportRow): ProfessorReportRow {
  return {
    ...row, componentesPrevistos: null, componentesPreenchidos: null, notasEmFalta: null,
    alunosSemNotasPautas: null,
    resumoAcademico: scopeForEmail(row.resumoAcademico),
    pendencias: row.pendencias.map(p => ({
      ...p, componentesPrevistos: null, componentesPreenchidos: null, notasEmFalta: null,
    })),
  };
}

/** Direcção: só os 5 prioritários viajam no payload; resto fica no portal. */
export function reportForDireccao(report: AcademicReport): {
  report: AcademicReport;
  restantes: number;
} {
  const pendentes = report.professores.lista.filter((p) => p.estado !== "completo");
  const top = pendentes.slice(0, 5).map((p) => professorReportForEmail({ ...p, pendencias: [], resumoAcademico: null }));
  return {
    report: {
      ...report,
      componentes: { previstos: null, preenchidos: null, emFalta: null },
      alunosSemNotasPautas: null,
      resumoAcademico: scopeForEmail(report.resumoAcademico),
      professores: { ...report.professores, lista: top },
    },
    restantes: Math.max(0, pendentes.length - top.length),
  };
}




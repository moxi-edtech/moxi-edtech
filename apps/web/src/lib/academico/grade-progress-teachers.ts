// Exact per-teacher aggregate over the canonical grade-progress reader
// (school_grade_progress_v1). The reader pages at 50 rows and re-runs per
// page, so the server reads every page up to the exact total and only then
// aggregates — a partial page is never presented as a teacher total.
//
// Identity is professor_id (turma_disciplinas.professor_id -> professores.id),
// never the name. Rows without a teacher form their own group and are never
// merged by name. sem_alunos/indisponivel are neither "finished" nor
// "missing": they are reported apart and never count as a teacher's fault.

export const GRADE_PROGRESS_PAGE_SIZE = 50;
// Declared ceiling: at most 40 reader executions per aggregate request.
// Above it the route answers an honest error instead of truncating; the
// durable fix is a per-teacher aggregate inside the canonical RPC (Core).
export const GRADE_PROGRESS_TEACHER_MAX_TOTAL = 2000;
export const GRADE_PROGRESS_TEACHER_PAGE_BATCH = 4;

export type GradeProgressState =
  | "concluida"
  | "por_concluir"
  | "notas_pendentes"
  | "sem_alunos"
  | "indisponivel";

export const GRADE_PROGRESS_STATES: readonly GradeProgressState[] = [
  "concluida",
  "por_concluir",
  "notas_pendentes",
  "sem_alunos",
  "indisponivel",
];

export type GradeProgressSummary = Record<GradeProgressState, number>;

export type GradeProgressRow = {
  id: string;
  turma_id: string;
  turma_nome: string | null;
  disciplina_id: string;
  disciplina_nome: string | null;
  professor_id: string | null;
  professor_nome: string | null;
  estado: GradeProgressState;
  missing: number | null;
  expected: number | null;
};

export type GradeProgressPage = {
  trimestre: number;
  ano: number;
  total: number;
  summary: GradeProgressSummary;
  items: GradeProgressRow[];
};

export type TeacherMissingPauta = {
  id: string;
  turma_id: string;
  turma_nome: string | null;
  disciplina_id: string;
  disciplina_nome: string | null;
  estado: "por_concluir" | "notas_pendentes";
  missing: number | null;
};

export type TeacherGradeProgress = {
  professor_id: string | null;
  professor_nome: string | null;
  /** True when rows for this id carried different names; name is display only. */
  nome_divergente: boolean;
  /** Actionable pautas: concluida + por_concluir + notas_pendentes. */
  pautas_total: number;
  concluidas: number;
  por_concluir: number;
  notas_pendentes: number;
  sem_alunos: number;
  indisponivel: number;
  missing_total: number;
  notas_previstas: number;
  notas_preenchidas: number;
  notas_em_falta: number;
  situacao_notas: "completo"|"parcial"|"sem_notas"|"por_verificar";
  /** Pautas still to finish, only for teachers in "faltam". */
  em_falta: TeacherMissingPauta[];
};

export type TeacherGradeAggregate = {
  total: number;
  notas: {previstas:number;preenchidas:number;em_falta:number;percentagem:number|null};
  professores: {completos:number;parciais:number;sem_notas:number;por_verificar:number};
  summary: GradeProgressSummary;
  /** Every actionable pauta concluded, at least one actionable. */
  terminaram: TeacherGradeProgress[];
  /** At least one pauta por_concluir/notas_pendentes. */
  faltam: TeacherGradeProgress[];
  /** Only sem_alunos/indisponivel pautas: neither finished nor missing. */
  sem_pautas_accionaveis: TeacherGradeProgress[];
  /** Rows with no teacher assigned, kept apart from every teacher. */
  sem_professor: TeacherGradeProgress | null;
};

export type TeacherAggregateResult =
  | { ok: true; aggregate: TeacherGradeAggregate }
  | { ok: false; reason: "invalid" | "inconsistent" | "too_large" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

const textOrNull = (value: unknown): string | null | undefined =>
  value === null || value === undefined
    ? null
    : typeof value === "string"
      ? value
      : undefined;

function parseRow(raw: unknown): GradeProgressRow | null {
  if (!isRecord(raw)) return null;
  const estado = raw.estado;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.turma_id !== "string" || !raw.turma_id) return null;
  if (typeof raw.disciplina_id !== "string" || !raw.disciplina_id) return null;
  if (!GRADE_PROGRESS_STATES.includes(estado as GradeProgressState)) return null;
  const turmaNome = textOrNull(raw.turma_nome);
  const disciplinaNome = textOrNull(raw.disciplina_nome);
  const professorId = textOrNull(raw.professor_id);
  const professorNome = textOrNull(raw.professor_nome);
  if (
    turmaNome === undefined ||
    disciplinaNome === undefined ||
    professorId === undefined ||
    professorNome === undefined
  ) {
    return null;
  }
  if (professorId !== null && !professorId) return null;
  const missing = raw.missing ?? null;
  if (missing !== null && !isCount(missing)) return null;
  const expected = raw.expected ?? null;
  if (expected !== null && !isCount(expected)) return null;
  const actionable = estado==="concluida"||estado==="por_concluir"||estado==="notas_pendentes";
  if (actionable && (!expected || expected<=0)) return null;
  if (!actionable && expected !== null) return null;
  if (estado==="concluida" && missing !== null) return null;
  if (estado==="por_concluir" && missing !== 0) return null;
  if (estado==="notas_pendentes" && (!missing || missing>expected)) return null;
  return {
    id: raw.id,
    turma_id: raw.turma_id,
    turma_nome: turmaNome,
    disciplina_id: raw.disciplina_id,
    disciplina_nome: disciplinaNome,
    professor_id: professorId,
    professor_nome: professorNome,
    estado: estado as GradeProgressState,
    missing,
    expected,
  };
}

/** Validate one reader page; null when the shape cannot be trusted. */
export function parseGradeProgressPage(raw: unknown): GradeProgressPage | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  if (!Number.isSafeInteger(raw.trimestre) || !Number.isSafeInteger(raw.ano)) return null;
  if (!isCount(raw.total) || !isRecord(raw.summary) || !Array.isArray(raw.items)) return null;
  if (raw.items.length > GRADE_PROGRESS_PAGE_SIZE) return null;
  const summary = {} as GradeProgressSummary;
  for (const state of GRADE_PROGRESS_STATES) {
    const value = raw.summary[state];
    if (!isCount(value)) return null;
    summary[state] = value;
  }
  const items: GradeProgressRow[] = [];
  for (const item of raw.items) {
    const row = parseRow(item);
    if (!row) return null;
    items.push(row);
  }
  return {
    trimestre: raw.trimestre as number,
    ano: raw.ano as number,
    total: raw.total,
    summary,
    items,
  };
}

const summaryTotal = (summary: GradeProgressSummary): number =>
  GRADE_PROGRESS_STATES.reduce((sum, state) => sum + summary[state], 0);

const sameSummary = (a: GradeProgressSummary, b: GradeProgressSummary): boolean =>
  GRADE_PROGRESS_STATES.every((state) => a[state] === b[state]);

/**
 * Aggregate every page of the unfiltered reader (q='', state='todos').
 * Pages must agree on trimestre/ano/total/summary, carry no duplicate row
 * ids, and add up exactly to the total (and to each summary count);
 * any divergence is rejected instead of presenting a partial aggregate.
 */
export function aggregateTeacherGradeProgress(
  pages: readonly GradeProgressPage[],
  expected: { trimestre: number; ano: number },
): TeacherAggregateResult {
  const first = pages[0];
  if (!first) return { ok: false, reason: "invalid" };
  if (first.trimestre !== expected.trimestre || first.ano !== expected.ano) {
    return { ok: false, reason: "inconsistent" };
  }
  if (first.total > GRADE_PROGRESS_TEACHER_MAX_TOTAL) {
    return { ok: false, reason: "too_large" };
  }
  const expectedPages = Math.max(1, Math.ceil(first.total / GRADE_PROGRESS_PAGE_SIZE));
  if (pages.length !== expectedPages) return { ok: false, reason: "inconsistent" };
  if (summaryTotal(first.summary) !== first.total) {
    return { ok: false, reason: "inconsistent" };
  }

  const seen = new Set<string>();
  const counted = Object.fromEntries(
    GRADE_PROGRESS_STATES.map((state) => [state, 0]),
  ) as GradeProgressSummary;
  const byTeacher = new Map<string, TeacherGradeProgress>();
  const semProfessor: { current: TeacherGradeProgress | null } = { current: null };
  let rows = 0;

  const groupFor = (row: GradeProgressRow): TeacherGradeProgress => {
    if (row.professor_id === null) {
      if (!semProfessor.current) semProfessor.current = {
        professor_id: null,
        professor_nome: null,
        nome_divergente: false,
        pautas_total: 0,
        concluidas: 0,
        por_concluir: 0,
        notas_pendentes: 0,
        sem_alunos: 0,
        indisponivel: 0,
        missing_total: 0, notas_previstas:0, notas_preenchidas:0, notas_em_falta:0, situacao_notas:"por_verificar",
        em_falta: [],
      };
      return semProfessor.current;
    }
    let group = byTeacher.get(row.professor_id);
    if (!group) {
      group = {
        professor_id: row.professor_id,
        professor_nome: row.professor_nome,
        nome_divergente: false,
        pautas_total: 0,
        concluidas: 0,
        por_concluir: 0,
        notas_pendentes: 0,
        sem_alunos: 0,
        indisponivel: 0,
        missing_total: 0, notas_previstas:0, notas_preenchidas:0, notas_em_falta:0, situacao_notas:"por_verificar",
        em_falta: [],
      };
      byTeacher.set(row.professor_id, group);
    } else if (row.professor_nome && group.professor_nome !== row.professor_nome) {
      // Same stable id, divergent display names: keep the first name and
      // flag it; identity never merges or splits by name.
      group.nome_divergente = true;
      group.professor_nome ??= row.professor_nome;
    }
    return group;
  };

  for (const [index, page] of pages.entries()) {
    if (
      page.trimestre !== first.trimestre ||
      page.ano !== first.ano ||
      page.total !== first.total ||
      !sameSummary(page.summary, first.summary)
    ) {
      return { ok: false, reason: "inconsistent" };
    }
    const expectedItems = Math.min(
      GRADE_PROGRESS_PAGE_SIZE,
      first.total - index * GRADE_PROGRESS_PAGE_SIZE,
    );
    if (page.items.length !== Math.max(0, expectedItems)) {
      return { ok: false, reason: "inconsistent" };
    }
    for (const row of page.items) {
      if (seen.has(row.id)) return { ok: false, reason: "inconsistent" };
      seen.add(row.id);
      rows += 1;
      counted[row.estado] += 1;
      const group = groupFor(row);
      if (row.expected) { group.notas_previstas += row.expected; const falta=row.estado==="concluida"?0:(row.missing??0); group.notas_em_falta += falta; group.notas_preenchidas += row.expected-falta; }
      if (row.estado === "concluida") {
        group.concluidas += 1;
        group.pautas_total += 1;
      } else if (row.estado === "por_concluir" || row.estado === "notas_pendentes") {
        group[row.estado] += 1;
        group.pautas_total += 1;
        group.missing_total += row.missing ?? 0;
        group.em_falta.push({
          id: row.id,
          turma_id: row.turma_id,
          turma_nome: row.turma_nome,
          disciplina_id: row.disciplina_id,
          disciplina_nome: row.disciplina_nome,
          estado: row.estado,
          missing: row.missing,
        });
      } else {
        group[row.estado] += 1;
      }
    }
  }

  if (rows !== first.total || !sameSummary(counted, first.summary)) {
    return { ok: false, reason: "inconsistent" };
  }

  const byName = (a: TeacherGradeProgress, b: TeacherGradeProgress): number =>
    (a.professor_nome ?? "").localeCompare(b.professor_nome ?? "", "pt") ||
    (a.professor_id ?? "").localeCompare(b.professor_id ?? "");

  const terminaram: TeacherGradeProgress[] = [];
  const faltam: TeacherGradeProgress[] = [];
  const semAccionaveis: TeacherGradeProgress[] = [];
  for (const group of byTeacher.values()) {
    if (group.por_concluir + group.notas_pendentes > 0) faltam.push(group);
    else if (group.pautas_total > 0) {
      group.em_falta = [];
      terminaram.push(group);
    } else semAccionaveis.push(group);
  }
  terminaram.sort(byName);
  faltam.sort(byName);
  semAccionaveis.sort(byName);
  if (
    semProfessor.current &&
    semProfessor.current.por_concluir + semProfessor.current.notas_pendentes === 0
  ) {
    semProfessor.current.em_falta = [];
  }

  const all=[...byTeacher.values(), ...(semProfessor.current?[semProfessor.current]:[])];
  for (const g of all) g.situacao_notas = g.notas_previstas===0?"por_verificar":g.notas_preenchidas===g.notas_previstas?"completo":g.notas_preenchidas===0?"sem_notas":"parcial";
  const notas=all.reduce((a,g)=>({previstas:a.previstas+g.notas_previstas,preenchidas:a.preenchidas+g.notas_preenchidas,em_falta:a.em_falta+g.notas_em_falta}),{previstas:0,preenchidas:0,em_falta:0});
  const professores={completos:0,parciais:0,sem_notas:0,por_verificar:0};
  for (const g of byTeacher.values()) professores[g.situacao_notas==="completo"?"completos":g.situacao_notas==="parcial"?"parciais":g.situacao_notas==="sem_notas"?"sem_notas":"por_verificar"]++;
  return {
    ok: true,
    aggregate: {
      notas:{...notas,percentagem:notas.previstas?Math.round(notas.preenchidas/notas.previstas*1000)/10:null},
      professores,
      total: first.total,
      summary: first.summary,
      terminaram,
      faltam,
      sem_pautas_accionaveis: semAccionaveis,
      sem_professor: semProfessor.current,
    },
  };
}

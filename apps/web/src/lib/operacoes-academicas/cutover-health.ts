import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

type ActiveAno = {
  id: string;
  ano: number;
  ativo: boolean;
} | null;

type YearCount = {
  ano: number;
  total: number;
};

export type CutoverHealthStatus = "OK" | "WARN" | "BLOCKED";

export type CutoverHealthContext = {
  from_session_id: string;
  to_session_id: string;
};

export type CutoverDiagnosticIssue = {
  code: string;
  domain: "context" | "technical" | "academic" | "financial";
  severity: "blocker" | "warning";
  scope: "school" | "source" | "target";
  message: string;
  count?: number;
};

export type CutoverHealthReport = {
  status: CutoverHealthStatus;
  can_cutover: boolean;
  escola_id: string;
  generated_at: string;
  active_year: ActiveAno;
  previous_year: ActiveAno;
  source_year: ActiveAno;
  target_year: ActiveAno;
  context_valid: boolean;
  metrics: {
    turmas_session_id_null: number;
    matriculas_session_id_null: number;
    historico_anos_total: number;
    snapshot_locks_total: number;
    mensalidades_competencia_fora_janela: number;
    mensalidades_sem_matricula_id: number;
    curriculos_classes_pendentes: number;
    pautas_anuais_pendentes: number;
    snapshot_locks_pendentes: number;
    matriculas_status_final_pendente: number;
    turmas_by_year: YearCount[];
    matriculas_by_year: YearCount[];
    mensalidades_by_year: YearCount[];
  };
  blockers: string[];
  warnings: string[];
  issues: CutoverDiagnosticIssue[];
  technical_errors: string[];
  /** Data completeness, not an execution or authorization grant. */
  data_complete: boolean;
};

function toNumericYear(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const m = value.match(/\d{4}/);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeYearCounts(rows: Array<{ ano_letivo: unknown; total: number }>): YearCount[] {
  const map = new Map<number, number>();
  for (const row of rows) {
    const year = toNumericYear(row.ano_letivo);
    if (!year) continue;
    map.set(year, (map.get(year) ?? 0) + Number(row.total || 0));
  }
  return Array.from(map.entries())
    .map(([ano, total]) => ({ ano, total }))
    .sort((a, b) => a.ano - b.ano);
}

type QueryResult = {
  count?: number | null;
  data?: unknown;
  error?: { message?: string; code?: string; details?: string } | null;
};

/**
 * Read an ordered result without trusting the API row cap. The caller must
 * order by a unique key and include that key in each row.
 * This is a completeness check, not a transactional snapshot.
 */
export async function readCompleteCutoverRows(
  fetchPage: (from: number, to: number) => PromiseLike<QueryResult>,
): Promise<QueryResult> {
  const pageSize = 500;
  const rows: unknown[] = [];
  const seen = new Set<string>();
  let expected: number | null = null;
  const incomplete = (): QueryResult => ({
    data: null, count: null, error: { message: "consulta incompleta ou alterada durante a verificação" },
  });
  do {
    const page = await fetchPage(rows.length, rows.length + pageSize - 1);
    if (page.error) return { data: null, count: null, error: page.error };
    if (!Array.isArray(page.data) || page.count == null ||
        !Number.isSafeInteger(page.count) || page.count < 0) return incomplete();
    if (expected === null) expected = page.count;
    if (expected !== page.count || rows.length + page.data.length > expected) return incomplete();
    if (page.data.length === 0 && rows.length < expected) return incomplete();
    for (const row of page.data) {
      const id = row?.id;
      if (typeof id !== "string" || seen.has(id)) return incomplete();
      seen.add(id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return { data: rows, count: expected };
}

type ClasseCursoRow = {
  id: string;
  curso_id: string | null;
};

type CurriculoClasseRow = {
  curso_id: string;
  classe_id: string | null;
  status: string | null;
};

type IdStatusRow = {
  id: string;
  status?: string | null;
};

type IdRow = {
  id: string;
};

type TurmaDisciplinaRow = {
  turma_id: string | null;
};

type PautaRow = {
  turma_id: string | null;
};

type SnapshotLockRow = {
  matricula_id: string | null;
  status: string | null;
};

function recordQueryError(label: string, result: QueryResult, technicalErrors: string[]) {
  if (result.error) {
    const message = result.error.message || "erro desconhecido";
    technicalErrors.push(`${label}: ${message}`);
    return;
  }
  // PostgREST can return only the first page without an error.
  if (Array.isArray(result.data) && result.count !== undefined &&
      (result.count == null || result.data.length !== result.count)) {
    technicalErrors.push(`${label}: consulta incompleta`);
  }
}

async function countRows(
  label: string,
  query: PromiseLike<QueryResult>,
  technicalErrors: string[]
): Promise<number> {
  try {
    const result = await query;
    recordQueryError(label, result, technicalErrors);
    if (!result.error && result.count == null) {
      technicalErrors.push(`${label}: contagem indisponível`);
    }
    return result.count ?? 0;
  } catch (err) {
    technicalErrors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    return 0;
  }
}

async function countTableByKnownYears(
  supabase: SupabaseClient<Database>,
  table: "turmas" | "matriculas" | "mensalidades",
  escolaId: string,
  years: number[],
  technicalErrors: string[]
): Promise<YearCount[]> {
  const rows = await Promise.all(
    years.map(async (year) => {
      const value = table === "mensalidades" ? String(year) : year;
      const total = await countRows(
        `${table}.${year}`,
        supabase
          .from(table)
          .select("id", { head: true, count: "exact" })
          .eq("escola_id", escolaId)
          .eq("ano_letivo", value),
        technicalErrors
      );
      return { ano: year, total };
    })
  );

  return rows.filter((row) => row.total > 0).sort((a, b) => a.ano - b.ano);
}

async function countSpecificYear(
  supabase: SupabaseClient<Database>,
  table: "turmas" | "matriculas" | "mensalidades",
  escolaId: string,
  year: number,
  operator: "lt" | "gt" | "eq" | "neq",
  technicalErrors: string[]
): Promise<number> {
  try {
    const value = table === "mensalidades" ? String(year) : year;
    let query = supabase
      .from(table)
      .select("id", { head: true, count: "exact" })
      .eq("escola_id", escolaId);

    if (operator === "lt") query = query.lt("ano_letivo", value);
    else if (operator === "gt") query = query.gt("ano_letivo", value);
    else if (operator === "eq") query = query.eq("ano_letivo", value);
    else if (operator === "neq") query = query.neq("ano_letivo", value);

    const result = await query;
    recordQueryError(`${table}.${operator}.${year}`, result, technicalErrors);
    if (!result.error && result.count == null) {
      technicalErrors.push(`${table}.${operator}.${year}: contagem indisponível`);
    }
    return result.count ?? 0;
  } catch (err) {
    technicalErrors.push(`${table}.${operator}.${year}: ${err instanceof Error ? err.message : String(err)}`);
    return 0;
  }
}

export async function buildCutoverHealthReport(
  supabase: SupabaseClient<Database>,
  escolaId: string,
  context?: CutoverHealthContext
): Promise<CutoverHealthReport> {
  const technicalErrors: string[] = [];
  let activeAnoRes: QueryResult = {};
  let anosLetivosRes: QueryResult = { data: [] };
  let turmasNullRes: QueryResult = { count: 0 };
  let matriculasNullRes: QueryResult = { count: 0 };
  let historicoRes: QueryResult = { count: 0 };
  let locksRes: QueryResult = { count: 0 };

  try {
    const [a, b, c, d, e, f] = await Promise.all([
      supabase
        .from("anos_letivos")
        .select("id,ano,ativo")
        .eq("escola_id", escolaId)
        .eq("ativo", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      readCompleteCutoverRows((from, to) => supabase
        .from("anos_letivos")
        .select("id,ano,ativo,data_inicio,data_fim", { count: "exact" })
        .eq("escola_id", escolaId)
        .order("id", { ascending: true }).range(from, to)),
      supabase
        .from("turmas")
        .select("id", { head: true, count: "exact" })
        .eq("escola_id", escolaId)
        .is("session_id", null),
      supabase
        .from("matriculas")
        .select("id", { head: true, count: "exact" })
        .eq("escola_id", escolaId)
        .is("session_id", null),
      supabase
        .from("historico_anos")
        .select("id", { head: true, count: "exact" })
        .eq("escola_id", escolaId),
      supabase
        .from("historico_snapshot_locks")
        .select("id", { head: true, count: "exact" })
        .eq("escola_id", escolaId),
    ]);
    activeAnoRes = a;
    anosLetivosRes = b;
    turmasNullRes = c;
    matriculasNullRes = d;
    historicoRes = e;
    locksRes = f;
  } catch (err) {
    technicalErrors.push(`dados base cutover: ${err instanceof Error ? err.message : String(err)}`);
  }

  recordQueryError("ano letivo ativo", activeAnoRes, technicalErrors);
  recordQueryError("anos letivos", anosLetivosRes, technicalErrors);
  recordQueryError("turmas sem session_id", turmasNullRes, technicalErrors);
  recordQueryError("matrículas sem session_id", matriculasNullRes, technicalErrors);
  recordQueryError("histórico anual", historicoRes, technicalErrors);
  recordQueryError("snapshot locks", locksRes, technicalErrors);
  for (const [label, result] of [
    ["turmas sem sessão", turmasNullRes],
    ["matrículas sem sessão", matriculasNullRes],
    ["histórico anual", historicoRes],
    ["snapshot locks", locksRes],
  ] as const) {
    if (!result.error && result.count == null) {
      technicalErrors.push(`${label}: contagem indisponível`);
    }
  }

  const activeAnoData = activeAnoRes.data as { id: string; ano: number; ativo: boolean } | null | undefined;
  const activeYearRow = activeAnoData
    ? { id: String(activeAnoData.id), ano: Number(activeAnoData.ano), ativo: Boolean(activeAnoData.ativo) }
    : null;

  const anosLetivosList = (anosLetivosRes.data ?? []) as Array<{ id: string; ano: number; data_inicio?: string; data_fim?: string; ativo?: boolean }>;

  const previousYearRow = activeYearRow
    ? anosLetivosList
        .filter((row) => Number(row.ano) < activeYearRow.ano)
        .sort((a, b) => Number(b.ano) - Number(a.ano))[0]
    : undefined;
  const previousYear = previousYearRow
    ? { id: String(previousYearRow.id), ano: Number(previousYearRow.ano), ativo: Boolean(previousYearRow.ativo) }
    : null;

  const toYear = (row: typeof anosLetivosList[number] | undefined): ActiveAno =>
    row ? { id: row.id, ano: Number(row.ano), ativo: Boolean(row.ativo) } : null;
  const sourceYear = context
    ? toYear(anosLetivosList.find((row) => row.id === context.from_session_id))
    : activeYearRow;
  const targetYear = context
    ? toYear(anosLetivosList.find((row) => row.id === context.to_session_id))
    : null;
  const contextValid = Boolean(sourceYear && (!context ||
    (targetYear && targetYear.id !== sourceYear.id && targetYear.ano > sourceYear.ano)));

  const knownYears = normalizeYearCounts(
    anosLetivosList.map((row) => ({ ano_letivo: row.ano, total: 0 }))
  ).map((row) => row.ano);

  let turmasByYear: YearCount[] = [];
  let matriculasByYear: YearCount[] = [];
  let mensalidadesByYear: YearCount[] = [];

  try {
    const res = await Promise.all([
      countTableByKnownYears(supabase, "turmas", escolaId, knownYears, technicalErrors),
      countTableByKnownYears(supabase, "matriculas", escolaId, knownYears, technicalErrors),
      countTableByKnownYears(supabase, "mensalidades", escolaId, knownYears, technicalErrors),
    ]);
    turmasByYear = res[0];
    matriculasByYear = res[1];
    mensalidadesByYear = res[2];
  } catch (err) {
    technicalErrors.push(`contagem anos: ${err instanceof Error ? err.message : String(err)}`);
  }

  let mensalidadesCompetenciaForaJanela = 0;
  let mensalidadesSemMatriculaId = 0;
  let curriculosClassesPendentes = 0;
  let pautasAnuaisPendentes = 0;
  let snapshotLocksPendentes = 0;
  let matriculasStatusFinalPendente = 0;

  const blockers: string[] = [];
  const warnings: string[] = [];
  const issues: CutoverDiagnosticIssue[] = [];
  function addIssue(issue: CutoverDiagnosticIssue) {
    issues.push(issue);
    (issue.severity === "blocker" ? blockers : warnings).push(issue.message);
  }

  if (!activeYearRow) {
    addIssue({ code: "ACTIVE_YEAR_MISSING", domain: "context", severity: "blocker", scope: "school", message: "Nenhum ano letivo ativo encontrado." });
  }
  if (context && !contextValid) {
    addIssue({ code: "CUTOVER_CONTEXT_INVALID", domain: "context", severity: "blocker", scope: "school", message: "Os anos de origem e destino não correspondem a uma transição válida desta escola." });
  }

  const turmasSessionNull = turmasNullRes.count ?? 0;
  const matriculasSessionNull = matriculasNullRes.count ?? 0;

  if (turmasSessionNull > 0) {
    addIssue({ code: "TURMA_SESSION_MISSING", domain: "technical", severity: "blocker", scope: "school", count: turmasSessionNull, message: `${turmasSessionNull} turma(s) sem session_id.` });
  }
  if (matriculasSessionNull > 0) {
    addIssue({ code: "MATRICULA_SESSION_MISSING", domain: "technical", severity: "blocker", scope: "school", count: matriculasSessionNull, message: `${matriculasSessionNull} matrícula(s) sem session_id.` });
  }

  if (sourceYear && contextValid) {
    const activeYear = sourceYear.ano;
    const activeAnoDetail = anosLetivosList.find((row) => row.id === sourceYear.id);
    const rawDataInicio = activeAnoDetail?.data_inicio;
    const rawDataFim = activeAnoDetail?.data_fim;


    try {
      const [classesRes, curriculosRes, turmasAtivasRes, matriculasAtivasRes, periodosAtivosRes] = await Promise.all([
        readCompleteCutoverRows((from, to) => supabase
          .from("classes")
          .select("id,curso_id", { count: "exact" })
          .eq("escola_id", escolaId)
          .order("id", { ascending: true }).range(from, to)),
        readCompleteCutoverRows((from, to) => supabase
          .from("curso_curriculos")
          .select("id,curso_id,classe_id,status", { count: "exact" })
          .eq("escola_id", escolaId)
          .eq("ano_letivo_id", sourceYear.id)
          .order("id", { ascending: true }).range(from, to)),
        readCompleteCutoverRows((from, to) => supabase
          .from("turmas")
          .select("id,status_validacao", { count: "exact" })
          .eq("escola_id", escolaId)
          .eq("session_id", sourceYear.id)
          .order("id", { ascending: true }).range(from, to)),
        readCompleteCutoverRows((from, to) => supabase
          .from("matriculas")
          .select("id,status", { count: "exact" })
          .eq("escola_id", escolaId)
          .eq("session_id", sourceYear.id)
          .order("id", { ascending: true }).range(from, to)),
        readCompleteCutoverRows((from, to) => supabase
          .from("periodos_letivos")
          .select("id", { count: "exact" })
          .eq("escola_id", escolaId)
          .eq("ano_letivo_id", sourceYear.id)
          .order("id", { ascending: true }).range(from, to)),
      ]);

      recordQueryError("classes para currículo", classesRes, technicalErrors);
      recordQueryError("currículos publicados por classe", curriculosRes, technicalErrors);
      recordQueryError("turmas ativas por sessão", turmasAtivasRes, technicalErrors);
      recordQueryError("matrículas ativas por sessão", matriculasAtivasRes, technicalErrors);
      recordQueryError("períodos letivos da sessão ativa", periodosAtivosRes, technicalErrors);

      const classesRows = (classesRes.data ?? []) as ClasseCursoRow[];
      const curriculoRows = (curriculosRes.data ?? []) as CurriculoClasseRow[];
      const turmasAtivas = (turmasAtivasRes.data ?? []) as IdStatusRow[];
      const matriculasAtivas = (matriculasAtivasRes.data ?? []) as IdStatusRow[];
      const periodoIds = ((periodosAtivosRes.data ?? []) as IdRow[]).map((row) => row.id);

      if (periodoIds.length === 0) {
        addIssue({ code: "SOURCE_PERIODS_MISSING", domain: "academic", severity: "blocker", scope: "source", message: "Ano letivo de origem sem períodos letivos configurados." });
      }

      const publishedByCurso = new Map<string, Set<string>>();
      for (const row of curriculoRows) {
        if (row.status !== "published" || !row.classe_id) continue;
        const set = publishedByCurso.get(row.curso_id) ?? new Set<string>();
        set.add(row.classe_id);
        publishedByCurso.set(row.curso_id, set);
      }

      curriculosClassesPendentes = classesRows.filter((row) => {
        if (!row.curso_id) return false;
        return !(publishedByCurso.get(row.curso_id) ?? new Set<string>()).has(row.id);
      }).length;

      const turmaIds = turmasAtivas.map((row) => row.id).filter(Boolean);
      if (turmaIds.length > 0) {
        const pautaSet = new Set<string>();
        const turmaDisciplinaSet = new Set<string>();
        // Bound IN-list sizes so larger schools do not exceed URL limits.
        for (let offset = 0; offset < turmaIds.length; offset += 100) {
          const turmaBatch = turmaIds.slice(offset, offset + 100);
          const [pautasRes, turmaDisciplinasRes] = await Promise.all([
            periodoIds.length === 0 ? Promise.resolve({ data: [], count: 0 } as QueryResult) :
              readCompleteCutoverRows((from, to) => supabase
                .from("pautas_oficiais")
                .select("id,turma_id", { count: "exact" })
                .eq("escola_id", escolaId)
                .eq("tipo", "anual")
                .eq("status", "SUCCESS")
                .in("turma_id", turmaBatch)
                .in("periodo_letivo_id", periodoIds)
                .order("id", { ascending: true }).range(from, to)),
            readCompleteCutoverRows((from, to) => supabase
              .from("turma_disciplinas")
              .select("id,turma_id", { count: "exact" })
              .eq("escola_id", escolaId)
              .in("turma_id", turmaBatch)
              .order("id", { ascending: true }).range(from, to)),
          ]);
          recordQueryError("pautas anuais oficiais", pautasRes, technicalErrors);
          recordQueryError("turma_disciplinas da sessão de origem", turmaDisciplinasRes, technicalErrors);
          for (const row of (pautasRes.data ?? []) as PautaRow[]) {
            if (row.turma_id) pautaSet.add(row.turma_id);
          }
          for (const row of (turmaDisciplinasRes.data ?? []) as TurmaDisciplinaRow[]) {
            if (row.turma_id) turmaDisciplinaSet.add(row.turma_id);
          }
        }
        pautasAnuaisPendentes = turmaIds.filter((id) => !pautaSet.has(id)).length;

        const turmasSemDisciplinas = turmaIds.filter((id) => !turmaDisciplinaSet.has(id)).length;
        if (turmasSemDisciplinas > 0) {
          addIssue({ code: "TURMA_DISCIPLINAS_MISSING", domain: "academic", severity: "blocker", scope: "source", count: turmasSemDisciplinas, message: `Turmas sem disciplinas vinculadas na sessão de origem: ${turmasSemDisciplinas}.` });
        }
      }

      const matriculaIds = matriculasAtivas.map((row) => row.id).filter(Boolean);
      matriculasStatusFinalPendente = matriculasAtivas.filter((row) => {
        const status = String(row.status ?? "").toLowerCase();
        return !["concluido", "reprovado", "reprovada", "reprovado_por_faltas", "reprovado_por_indisciplina", "transferido", "inativo", "desistente", "trancado"].includes(status);
      }).length;

      if (matriculaIds.length > 0) {
        const locksAtivosRes = await readCompleteCutoverRows((from, to) => supabase
          .from("historico_snapshot_locks")
          .select("id,matricula_id,status", { count: "exact" })
          .eq("escola_id", escolaId)
          .eq("ano_letivo_id", sourceYear.id)
          .order("id", { ascending: true }).range(from, to));

        recordQueryError("snapshot locks por matrícula ativa", locksAtivosRes, technicalErrors);

        const closedLocks = new Set(
          ((locksAtivosRes.data ?? []) as SnapshotLockRow[])
            .filter((row) => row.status === "fechado" && row.matricula_id)
            .map((row) => row.matricula_id as string)
        );
        snapshotLocksPendentes = matriculaIds.filter((id) => !closedLocks.has(id)).length;
      }

      // Split check between Past and Future data
      const tables: Array<"turmas" | "matriculas" | "mensalidades"> = ["turmas", "matriculas", "mensalidades"];

      for (const table of tables) {
          const past = await countSpecificYear(supabase, table, escolaId, activeYear, "lt", technicalErrors);
          const future = await countSpecificYear(supabase, table, escolaId, activeYear, "gt", technicalErrors);
          const nulls = await countRows(`${table}.null`, supabase.from(table).select("id", {head: true, count: 'exact'}).eq("escola_id", escolaId).is("ano_letivo", null), technicalErrors);

          if (past > 0) {
              addIssue({ code: `LEGACY_PAST_RECORDS_${table.toUpperCase()}`, domain: "technical", severity: "blocker", scope: "school", count: past, message: `Detectados registros de anos PASSADOS vinculados à escola (${table}: ${past}). Realize o arquivamento primeiro.` });
          }
          if (nulls > 0) {
              addIssue({ code: `YEAR_MISSING_${table.toUpperCase()}`, domain: "technical", severity: "blocker", scope: "school", count: nulls, message: `Detectados registros com ano_letivo NULO (${table}: ${nulls}).` });
          }
          if (future > 0) {
              addIssue({ code: `FUTURE_RECORDS_${table.toUpperCase()}`, domain: "context", severity: "warning", scope: "school", count: future, message: `Detectados registros de anos FUTUROS (${table}: ${future}). Isto é normal se estiver a preparar a virada.` });
          }
      }

      mensalidadesSemMatriculaId = await countRows(
        "mensalidades.sem_matricula_id",
        supabase
          .from("mensalidades")
          .select("id", { head: true, count: "exact" })
          .eq("escola_id", escolaId)
          .is("matricula_id", null),
        technicalErrors
      );

      if (rawDataInicio && rawDataFim) {
        const mensalidadesRes = await readCompleteCutoverRows((from, to) => supabase
          .from("mensalidades")
          .select("id,ano_referencia,mes_referencia", { count: "exact" })
          .eq("escola_id", escolaId)
          .order("id", { ascending: true }).range(from, to));
        const { error: mensalidadesError, count: mensalidadesCount } = mensalidadesRes;
        const mensalidadesRaw = mensalidadesRes.data as Array<{
          ano_referencia: number | null; mes_referencia: number | null;
        }> | null;

        if (mensalidadesError) {
          technicalErrors.push(`mensalidades.competencia_janela: ${mensalidadesError.message}`);
        } else if (mensalidadesCount == null || mensalidadesRaw?.length !== mensalidadesCount) {
          technicalErrors.push("mensalidades.competencia_janela: consulta incompleta");
        } else {
          const start = new Date(`${rawDataInicio}T00:00:00.000Z`);
          const end = new Date(`${rawDataFim}T23:59:59.999Z`);
          const startMs = start.getTime();
          const endMs = end.getTime();

          mensalidadesCompetenciaForaJanela = (mensalidadesRaw ?? []).reduce((acc, row) => {
            const year = Number(row.ano_referencia);
            const month = Number(row.mes_referencia);
            if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return acc + 1;
            const ref = new Date(Date.UTC(year, month - 1, 1));
            const inside = ref.getTime() >= startMs && ref.getTime() <= endMs;
            return inside ? acc : acc + 1;
          }, 0);
        }
      }

      if (mensalidadesCompetenciaForaJanela > 0) {
        addIssue({ code: "MONTHLY_COMPETENCE_REVIEW", domain: "financial", severity: "blocker", scope: "school", count: mensalidadesCompetenciaForaJanela, message: `Mensalidades fora da janela do ano letivo de origem: ${mensalidadesCompetenciaForaJanela}.` });
      }

      if (mensalidadesSemMatriculaId > 0) {
        addIssue({ code: "MONTHLY_ENROLLMENT_MISSING", domain: "financial", severity: "blocker", scope: "school", count: mensalidadesSemMatriculaId, message: `Mensalidades sem matrícula vinculada: ${mensalidadesSemMatriculaId}.` });
      }

      if (curriculosClassesPendentes > 0) {
        addIssue({ code: "SOURCE_CURRICULUM_PENDING", domain: "academic", severity: "blocker", scope: "source", count: curriculosClassesPendentes, message: `Classes sem currículo publicado no ano de origem: ${curriculosClassesPendentes}.` });
      }

      if (pautasAnuaisPendentes > 0) {
        addIssue({ code: "ANNUAL_PAUTA_PENDING", domain: "academic", severity: "blocker", scope: "source", count: pautasAnuaisPendentes, message: `Turmas sem pauta anual oficial gerada: ${pautasAnuaisPendentes}.` });
      }

      if (matriculasStatusFinalPendente > 0) {
        addIssue({ code: "FINAL_RESULT_PENDING", domain: "academic", severity: "blocker", scope: "source", count: matriculasStatusFinalPendente, message: `Matrículas ainda sem estado final para promoção: ${matriculasStatusFinalPendente}.` });
      }

      if (snapshotLocksPendentes > 0) {
        addIssue({ code: "HISTORY_PENDING", domain: "academic", severity: "blocker", scope: "source", count: snapshotLocksPendentes, message: `Matrículas sem snapshot histórico fechado: ${snapshotLocksPendentes}.` });
      }
    } catch (err) {
      technicalErrors.push(`verificações ativas: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const historicoTotal = historicoRes.count ?? 0;
  const locksTotal = locksRes.count ?? 0;

  if (historicoTotal === 0) {
    addIssue({ code: "NO_HISTORY_RECORDS", domain: "academic", severity: "warning", scope: "school", message: "Sem registros em historico_anos." });
  }
  if (locksTotal === 0) {
    addIssue({ code: "NO_HISTORY_LOCKS", domain: "academic", severity: "warning", scope: "school", message: "Sem registros em historico_snapshot_locks." });
  }

  if (technicalErrors.length > 0) {
    const message = "Falha técnica ao calcular saúde da virada. Tente novamente.";
    blockers.unshift(message);
    issues.unshift({ code: "DIAGNOSTIC_INCOMPLETE", domain: "technical", severity: "blocker", scope: "school", count: technicalErrors.length, message });
  }

  const status: CutoverHealthStatus = blockers.length > 0 ? "BLOCKED" : warnings.length > 0 ? "WARN" : "OK";

  return {
    status,
    can_cutover: status !== "BLOCKED",
    escola_id: escolaId,
    generated_at: new Date().toISOString(),
    active_year: activeYearRow,
    previous_year: previousYear,
    source_year: sourceYear,
    target_year: targetYear,
    context_valid: contextValid,
    metrics: {
      turmas_session_id_null: turmasSessionNull,
      matriculas_session_id_null: matriculasSessionNull,
      historico_anos_total: historicoTotal,
      snapshot_locks_total: locksTotal,
      mensalidades_competencia_fora_janela: mensalidadesCompetenciaForaJanela,
      mensalidades_sem_matricula_id: mensalidadesSemMatriculaId,
      curriculos_classes_pendentes: curriculosClassesPendentes,
      pautas_anuais_pendentes: pautasAnuaisPendentes,
      snapshot_locks_pendentes: snapshotLocksPendentes,
      matriculas_status_final_pendente: matriculasStatusFinalPendente,
      turmas_by_year: turmasByYear,
      matriculas_by_year: matriculasByYear,
      mensalidades_by_year: mensalidadesByYear,
    },
    blockers,
    warnings,
    issues,
    technical_errors: technicalErrors,
    data_complete: technicalErrors.length === 0,
  };
}

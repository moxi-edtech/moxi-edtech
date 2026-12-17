type Param = string | string[] | undefined;
export type GradeOverviewSearch = {
  q?: Param; ano?: Param; classe?: Param; turma?: Param; disciplina?: Param; periodo?: Param; professor?: Param;
  avaliacao?: Param; orderBy?: Param; dir?: Param; page?: Param; pageSize?: Param;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id = (value: Param) => typeof value === 'string' && uuid.test(value) ? value : undefined;
const positive = (value: Param, fallback: number, max: number) =>
  typeof value === 'string' && /^\d{1,6}$/.test(value) ? Math.min(max, Math.max(1, Number(value))) : fallback;

export function parseGradeOverview(search: GradeOverviewSearch) {
  const turma = id(search.turma);
  return {
    q: typeof search.q === 'string' ? search.q.replace(/\*/g, '').trim().slice(0, 100) : '',
    ano: typeof search.ano === 'string' && /^\d{4}$/.test(search.ano) ? Number(search.ano) : undefined,
    classe: id(search.classe),
    turma,
    disciplina: id(search.disciplina),
    professor: id(search.professor),
    periodo: typeof search.periodo === 'string' && /^[123]$/.test(search.periodo) ? Number(search.periodo) : undefined,
    avaliacao: turma ? id(search.avaliacao) : undefined,
    orderBy: search.orderBy === 'nota' ? 'nota' as const : 'recentes' as const,
    dir: search.orderBy === 'nota' && search.dir === 'asc' ? 'asc' as const : 'desc' as const,
    page: positive(search.page, 1, 100_000),
    pageSize: positive(search.pageSize, 20, 100),
  };
}

/** Escape LIKE metacharacters without treating the search as a PostgREST expression. */
export function gradeNamePattern(name: string) {
  return '%' + name.replace(/\*/g, '').replace(/[\\%_]/g, (char) => '\\' + char) + '%';
}

export function gradeOverviewParams(filters: ReturnType<typeof parseGradeOverview>, page?: number) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.ano !== undefined) params.set('ano', String(filters.ano));
  if (filters.classe) params.set('classe', filters.classe);
  if (filters.turma) params.set('turma', filters.turma);
  if (filters.disciplina) params.set('disciplina', filters.disciplina);
  if (filters.professor) params.set('professor', filters.professor);
  if (filters.periodo) params.set('periodo', String(filters.periodo));
  if (filters.avaliacao) params.set('avaliacao', filters.avaliacao);
  if (filters.orderBy === 'nota') {
    params.set('orderBy', filters.orderBy);
    if (filters.dir === 'asc') params.set('dir', filters.dir);
  }
  if (filters.pageSize !== 20) params.set('pageSize', String(filters.pageSize));
  if (page && page > 1) params.set('page', String(page));
  return params;
}

export function gradeLaunchProgress(rows: ReadonlyArray<{
  notas: ReadonlyArray<{ valor: number | null; is_isento: boolean | null }>;
}>) {
  const progress = { recorded: 0, exempt: 0, pending: 0 };
  for (const { notas } of rows) {
    const grade = notas[0];
    if (grade?.is_isento) progress.exempt++;
    else if (typeof grade?.valor === 'number' && Number.isFinite(grade.valor)) progress.recorded++;
    else progress.pending++;
  }
  return progress;
}

/** A launch opens the notes consultation, not the official publication. */
export function gradeActivityQuery(payload: Record<string, unknown>) {
  const turma = typeof payload.turma_id === 'string' ? id(payload.turma_id) : undefined;
  if (!turma) return null;
  const trimestre = payload.trimestre;
  const scope = parseGradeOverview({
    turma,
    periodo: typeof trimestre === 'number' || typeof trimestre === 'string' ? String(trimestre) : undefined,
    avaliacao: typeof payload.avaliacao_id === 'string' ? payload.avaliacao_id : undefined,
  });
  return gradeOverviewParams(scope);
}

export function legacyTeacherOfferingIds(
  links: ReadonlyArray<{ turma_id: string; disciplina_id: string }>,
  offerings: ReadonlyArray<{ id: string; turma_id: string; disciplina_id?: string | null }>,
) {
  const pairs = new Set(links.map(row => row.turma_id + ':' + row.disciplina_id));
  return offerings.filter(row => row.disciplina_id && pairs.has(row.turma_id + ':' + row.disciplina_id))
    .map(row => row.id).filter(value => uuid.test(value));
}

/** Options come from real school-scoped offerings, not unrelated catalog entries. */
export function gradeOfferingOptions(
  offerings: ReadonlyArray<{ id: string; turma_id: string; disciplina_id: string | null | undefined; professor_id: string | null }>,
  links: ReadonlyArray<{ turma_id: string; disciplina_id: string; professor_id: string }>,
  disciplina?: string,
  professor?: string,
) {
  const disciplines = new Set<string>();
  const teachers = new Set<string>();
  const legacyIds = new Set<string>();
  const legacyByPair = new Map<string, Set<string>>();
  for (const link of links) {
    const key = link.turma_id + ':' + link.disciplina_id;
    const ids = legacyByPair.get(key) ?? new Set<string>();
    ids.add(link.professor_id);
    legacyByPair.set(key, ids);
  }
  for (const offering of offerings) {
    if (!offering.disciplina_id) continue;
    disciplines.add(offering.disciplina_id);
    if (disciplina && offering.disciplina_id !== disciplina) continue;
    if (offering.professor_id) teachers.add(offering.professor_id);
    else {
      const ids = legacyByPair.get(offering.turma_id + ':' + offering.disciplina_id);
      for (const teacher of ids ?? []) teachers.add(teacher);
      if (professor && ids?.has(professor) && uuid.test(offering.id)) legacyIds.add(offering.id);
    }
  }
  return { disciplines, teachers, legacyIds: [...legacyIds] };
}

type Param = string | string[] | undefined;
export type GradeOverviewSearch = {
  q?: Param; turma?: Param; disciplina?: Param; periodo?: Param;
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
    turma,
    disciplina: id(search.disciplina),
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
  if (filters.turma) params.set('turma', filters.turma);
  if (filters.disciplina) params.set('disciplina', filters.disciplina);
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

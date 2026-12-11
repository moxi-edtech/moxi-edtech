import type { EscalaAcademica } from './regime-academico';

export type ActivityPautaSearch = {
  turma_id?: string | string[];
  avaliacao_id?: string | string[];
  trimestre?: string | string[];
  pagina?: string | string[];
};

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function parseActivityPautaScope(search: ActivityPautaSearch) {
  if (typeof search.turma_id !== 'string' || !idPattern.test(search.turma_id)) return null;
  if (search.avaliacao_id !== undefined &&
    (typeof search.avaliacao_id !== 'string' || !idPattern.test(search.avaliacao_id))) return null;
  if (search.trimestre !== undefined &&
    (typeof search.trimestre !== 'string' || !/^[123]$/.test(search.trimestre))) return null;
  const page = typeof search.pagina === 'string' && /^\d{1,6}$/.test(search.pagina)
    ? Math.max(1, Number(search.pagina)) : 1;
  return { turmaId: search.turma_id, avaliacaoId: search.avaliacao_id, trimestre: search.trimestre ? Number(search.trimestre) : undefined, page };
}

const gradeStates = {
  pending: { label: 'Por lançar', tone: 'text-muted-foreground' },
  exempt: { label: 'Isento', tone: 'text-muted-foreground' },
  registered: { label: 'Registada', tone: 'text-foreground' },
  above: { label: 'Atingiu o mínimo', tone: 'text-emerald-700 dark:text-emerald-300' },
  below: { label: 'Abaixo do mínimo', tone: 'text-destructive' },
} as const;

/**
 * Describe the recorded mark, not a student's term/final decision. A raw
 * component on an unlike scale has a maximum but no inferred cut-off.
 */
export function describeActivityPautaGrade(
  grade: { valor: number | null; is_isento?: boolean | null },
  assessmentMax: number | null,
  regime: EscalaAcademica | null,
) {
  if (grade.is_isento) return gradeStates.exempt;
  if (grade.valor === null || !Number.isFinite(grade.valor)) return gradeStates.pending;
  const cutoff = regime === 'quantitativa_primario' && assessmentMax === 10 ? 5
    : regime === 'quantitativa_secundario' && assessmentMax === 20 ? 10
    : null;
  return cutoff === null || grade.valor < 0 || (assessmentMax !== null && grade.valor > assessmentMax)
    ? gradeStates.registered
    : grade.valor >= cutoff ? gradeStates.above : gradeStates.below;
}

export function formatActivityPautaMark(grade: { valor: number | null; is_isento?: boolean | null }, max: number | null) {
  if (grade.is_isento || grade.valor === null || !Number.isFinite(grade.valor)) return '—';
  const formatter = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 });
  return formatter.format(grade.valor) + (max !== null && Number.isFinite(max) && max > 0 ? ' / ' + formatter.format(max) : '');
}

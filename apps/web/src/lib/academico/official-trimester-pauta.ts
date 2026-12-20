import { parseActivityPautaScope, type ActivityPautaSearch } from './activity-pauta-preview';

export type OfficialPautaSearch = ActivityPautaSearch & {
  pauta?: string | string[];
  periodo_letivo_id?: string | string[];
};

type OfficialPautaInput = {
  turma_id?: unknown;
  avaliacao_id?: unknown;
  trimestre?: unknown;
  periodo_letivo_id?: unknown;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const asId = (value: unknown) => typeof value === 'string' && uuid.test(value) ? value : undefined;
const asTrimester = (value: unknown) =>
  (typeof value === 'string' || typeof value === 'number') && /^[123]$/.test(String(value)) ? String(value) : undefined;

export function officialPautaQuery(input: OfficialPautaInput) {
  const turma = asId(input.turma_id);
  const assessment = asId(input.avaliacao_id);
  const term = asTrimester(input.trimestre);
  const period = asId(input.periodo_letivo_id);
  if (!turma || (!assessment && !term && !period)) return null;
  const params = new URLSearchParams({ pauta: 'oficial', turma_id: turma });
  if (assessment) params.set('avaliacao_id', assessment);
  if (term) params.set('trimestre', term);
  if (period) params.set('periodo_letivo_id', period);
  return params;
}

export function parseOfficialPautaScope(search: OfficialPautaSearch) {
  const scope = parseActivityPautaScope(search);
  const periodId = asId(search.periodo_letivo_id);
  if (!scope || (search.periodo_letivo_id !== undefined && !periodId)
    || (!scope.avaliacaoId && !scope.trimestre && !periodId)) return null;
  return { ...scope, periodId };
}

type Publication = { status: string; pdf_path: string } | null;
export function officialPautaState(publication: Publication, escolaId: string) {
  if (!publication) return 'unpublished';
  if (publication.status === 'PROCESSING') return 'processing';
  if (publication.status === 'FAILED') return 'failed';
  if (publication.status !== 'SUCCESS') return 'unpublished';
  // Legacy and batch paths differ, but both must be inside this school's prefix.
  const path = publication.pdf_path;
  if (!path.startsWith(escolaId + '/') || !/\.pdf$/i.test(path) ||
    path.split('/').some(segment => !segment || segment === '.' || segment === '..') ||
    /[%\\?#]/.test(path)) return 'unavailable';
  return 'published';
}

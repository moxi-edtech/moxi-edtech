import ActivityPautaPreview from '@/components/academico/ActivityPautaPreview';
import GradeOverview from '@/components/academico/GradeOverview';
import OfficialTrimesterPauta from '@/components/academico/OfficialTrimesterPauta';
import type { OfficialPautaSearch } from '@/lib/academico/official-trimester-pauta';
import type { GradeOverviewSearch } from '@/lib/academico/grade-overview';

export const dynamic = 'force-dynamic';

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<OfficialPautaSearch & GradeOverviewSearch>;
}) {
  const [{ id }, result] = await Promise.all([params, searchParams]);
  const search = result ?? {};
  if (search.pauta === 'oficial') return <OfficialTrimesterPauta escolaParam={id} search={search} portalBase="operacoes" />;
  if (search.turma_id !== undefined || search.avaliacao_id !== undefined || search.trimestre !== undefined) {
    return <ActivityPautaPreview escolaParam={id} search={search} portalBase="operacoes" />;
  }
  return <GradeOverview escolaParam={id} search={search} portalBase="operacoes" />;
}

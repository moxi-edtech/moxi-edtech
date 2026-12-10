import ActivityPautaPreview from '@/components/academico/ActivityPautaPreview';
import GradeOverview from '@/components/academico/GradeOverview';
import type { ActivityPautaSearch } from '@/lib/academico/activity-pauta-preview';
import type { GradeOverviewSearch } from '@/lib/academico/grade-overview';

export const dynamic = 'force-dynamic';

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<ActivityPautaSearch & GradeOverviewSearch>;
}) {
  const [{ id }, result] = await Promise.all([params, searchParams]);
  const search = result ?? {};
  if (search.turma_id !== undefined || search.avaliacao_id !== undefined || search.trimestre !== undefined) {
    return <ActivityPautaPreview escolaParam={id} search={search} portalBase="operacoes" />;
  }
  return <GradeOverview escolaParam={id} search={search} portalBase="operacoes" />;
}

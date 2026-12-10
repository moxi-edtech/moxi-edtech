import ActivityPautaPreview from '@/components/academico/ActivityPautaPreview';
import type { ActivityPautaSearch } from '@/lib/academico/activity-pauta-preview';

export const dynamic = 'force-dynamic';

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<ActivityPautaSearch>;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return <ActivityPautaPreview escolaParam={id} search={search ?? {}} portalBase="operacoes" />;
}

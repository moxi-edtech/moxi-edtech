import SistemaCobrancas from "@/app/escola/[id]/(portal)/financeiro/radar/page";
import { redirect } from "next/navigation";
import { requireSecretariaFinancialContext } from "@/lib/secretaria/require-financial-read";
import { buildFinancialWorkspaceHref } from "@/lib/navigation";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SecretariaRadarPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ ano_letivo_id?: string }> }) {
  const { id } = await params;
  const query = await searchParams;
  const year = typeof query?.ano_letivo_id === "string" ? query.ano_letivo_id : undefined;
  const { escolaId, scope } = await requireSecretariaFinancialContext(id, year);
  if (!year) redirect(buildFinancialWorkspaceHref(id, "radar", "/secretaria", scope.id));
  return <SistemaCobrancas key={escolaId + ":" + scope.id} />;
}

import CarteiraCobrancasClient from "@/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { redirect } from "next/navigation";
import { requireSecretariaFinancialContext } from "@/lib/secretaria/require-financial-read";
import { buildFinancialWorkspaceHref } from "@/lib/navigation";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SecretariaPropinasPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ ano_letivo_id?: string }> }) {
  const { id } = await params;
  const query = await searchParams;
  const year = typeof query?.ano_letivo_id === "string" ? query.ano_letivo_id : undefined;
  const { escolaId, scope } = await requireSecretariaFinancialContext(id, year);
  if (!year) redirect(buildFinancialWorkspaceHref(id, "cobrancas", "/secretaria", scope.id));
  return <div className={PORTAL_PAGE_INSET}>
    <CarteiraCobrancasClient key={escolaId + ":" + scope.id} schoolId={escolaId} readOnly={scope.status !== "ACTIVE"} />
  </div>;
}

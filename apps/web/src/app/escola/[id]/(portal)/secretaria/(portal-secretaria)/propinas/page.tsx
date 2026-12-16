import CarteiraCobrancasClient from "@/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { requireSecretariaFinancialRead } from "@/lib/secretaria/require-financial-read";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SecretariaPropinasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const escolaId = await requireSecretariaFinancialRead(id);
  return <div className={PORTAL_PAGE_INSET}>
    <CarteiraCobrancasClient key={escolaId} schoolId={escolaId} readOnly />
  </div>;
}

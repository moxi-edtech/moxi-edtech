import { notFound } from "next/navigation";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { readFiscalSchoolPortal } from "@/lib/fiscal/school-portal.server";
import { FiscalSchoolWorkspace } from "@/components/fiscal/FiscalSchoolWorkspace";

export const dynamic = "force-dynamic";

// /operacoes/financeiro/documentos-fiscais uses the existing Financeiro rewrite.
// The legacy fiscal issuer and rectification routes remain suspended.
export default async function FiscalSchoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await readFiscalSchoolPortal(id, true);
  if (!access || !["financeiro", "admin_financeiro"].includes(access.role)) notFound();
  return <div className={PORTAL_PAGE_INSET}><FiscalSchoolWorkspace data={access} /></div>;
}

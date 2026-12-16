import Link from "next/link";
import RadarInadimplenciaActive from "@/app/financeiro/_components/RadarInadimplenciaActive";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { requireSecretariaFinancialRead } from "@/lib/secretaria/require-financial-read";
import { buildFinancialWorkspaceHref, buildPortalHref } from "@/lib/navigation";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SecretariaRadarPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ ano_letivo_id?: string }>;
}) {
  const { id } = await params;
  const escolaId = await requireSecretariaFinancialRead(id);
  const query = await searchParams;
  const year = typeof query?.ano_letivo_id === "string" ? query.ano_letivo_id : null;
  return <div className={PORTAL_PAGE_INSET + " space-y-6"}>
    <DashboardHeader title="Radar de inadimplência" breadcrumbs={[
      { label: "Secretaria", href: buildPortalHref(id, "/secretaria") },
      { label: "Radar" },
    ]} />
    <nav aria-label="Vistas de cobranças" className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2">
      <Link href={buildFinancialWorkspaceHref(id, "cobrancas", "/secretaria", year)} className="rounded-xl px-3 py-2 text-sm font-medium text-foreground hover:bg-muted">Cobranças</Link>
      <span aria-current="page" className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900">Radar de inadimplência</span>
    </nav>
    <RadarInadimplenciaActive key={escolaId + ":" + (year ?? "active")} schoolId={escolaId} disableActions />
  </div>;
}

import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { supabaseServer } from "@/lib/supabaseServer";
import AuditPageView from "@/components/audit/AuditPageView";
import AdmissaoWizardClient from "@/components/secretaria/AdmissaoWizardClient";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { resolveSecretariaEscolaIdForPage } from "@/lib/secretaria/resolveSecretariaEscolaIdForPage";

export const dynamic = 'force-dynamic'

type PageProps = {
  params?: Promise<{ id?: string }>;
};

export default async function Page({ params }: PageProps = {}) {
  const routeParams = params ? await params : null;
  const escolaSlug = routeParams?.id ?? null;
  const s = await supabaseServer()
  const { data: sess } = await s.auth.getUser()
  const user = sess?.user
  let escolaId: string | null = null
  if (user) {
    escolaId = await resolveSecretariaEscolaIdForPage(
      s as any,
      user.id,
      routeParams?.id ?? null
    )
  }

  if (!escolaId) {
    return (
      <>
        <AuditPageView portal="secretaria" acao="PAGE_VIEW" entity="admissao_wizard" />
        <div className={PORTAL_PAGE_INSET}>Vincule seu perfil a uma escola para iniciar uma nova admissão.</div>
      </>
    )
  }

  return (
    <div className={PORTAL_PAGE_INSET}>
      <AuditPageView portal="secretaria" acao="PAGE_VIEW" entity="admissoes_wizard" />
      <DashboardHeader
        title="Nova matrícula"
        breadcrumbs={[
          { label: "Início", href: "/" },
          { label: "Secretaria", href: "/secretaria" },
          { label: "Matrículas", href: "/secretaria/admissoes" },
          { label: "Novo" },
        ]}
      />
      <AdmissaoWizardClient escolaId={escolaId} escolaSlug={escolaSlug} />
    </div>
  )
}

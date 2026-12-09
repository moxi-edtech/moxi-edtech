import { notFound } from "next/navigation";
import Sidebar from "@/components/layout/klasse/Sidebar";
import { InstitutionalMetricGrid } from "@/components/institutional-access/InstitutionalMetricGrid";
import SignOutButton from "@/components/auth/SignOutButton";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { directorNavigation, isDirectorRole } from "@/lib/institutional-access/director-routes";

export const dynamic = "force-dynamic";

export default async function DirectorPage({ params }: { params: Promise<{ id: string }> }) {
  // Portal preview is independent from staff creation; both remain closed
  // until the effective academic policies are homologated.
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") notFound();
  const { id } = await params;
  const db = await supabaseServer();
  const { escolaId } = await resolveEscolaParam(db, id);
  if (!escolaId) notFound();
  const authority = await readInstitutionalAuthority(db, escolaId);
  if (!authority || !isDirectorRole(authority.membershipRole)) notFound();
  const items = directorNavigation(authority, escolaId, authority.userId);
  if (!items.length) notFound();
  const title = authority.membershipRole === "diretor_geral" ? "Direção" : "Gestão Pedagógica";

  return <div className="min-h-screen bg-background md:flex">
    <div className="hidden md:block"><Sidebar items={items} portalTitle={title}/></div>
    <main className="min-w-0 flex-1">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6">
        <h1 className="text-lg font-semibold text-klasse-green">{title}</h1>
        <SignOutButton/>
      </header>
      <div className="mx-auto max-w-6xl p-4 md:p-6 space-y-4">
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Visão geral académica</h2>
          {authority.summary ? <div className="mt-4"><InstitutionalMetricGrid capabilities={authority.capabilities} values={authority.summary}/></div> :
            <p role="alert" className="mt-1 text-sm text-muted-foreground">Indicadores indisponíveis. Não foi possível confirmar os dados da escola.</p>}
        </section>
      </div>
    </main>
  </div>;
}

import Link from "next/link";
import { notFound } from "next/navigation";
import {DirectorShell} from "@/components/layout/klasse/DirectorShell";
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
  if (process.env.KLASSE_IDENTITY_ADMIN_READ === "true") {
    const rpc = db as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
    const {data,error} = await rpc.rpc("klasse_identity_admin_portals",{p_school:escolaId});
    if (!error && Array.isArray(data)) {
      for(const portal of ["operacoes","admin"] as const) {
        if(data.includes(portal))items.push({href:`/escola/${escolaId}/${portal}/gestao-acessos`,label:portal==="operacoes"?"Gestão de acessos":"Acessos académicos",icon:"ShieldCheck"});
      }
    }
  }
  if (!items.length) notFound();
  const title = authority.membershipRole === "diretor_geral" ? "Direcção da escola" : "Direcção pedagógica";

  return <DirectorShell title={title} schoolId={escolaId} items={items}>
        {items.slice(1).map(item=><Link key={item.href} href={item.href} className="mr-2 inline-flex rounded-xl border border-border px-4 py-2 text-sm font-medium text-klasse-green">{item.label}</Link>)}
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Académico</h2>
          <p className="mt-1 text-sm text-muted-foreground">As funcionalidades disponíveis para o seu perfil aparecem neste espaço.</p>
        </section>
  </DirectorShell>;
}

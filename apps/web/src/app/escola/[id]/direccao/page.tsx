import Link from "next/link";
import { notFound } from "next/navigation";
import {DirectorShell} from "@/components/layout/klasse/DirectorShell";
import DirectorCurriculumWorkspace from "@/components/institutional-access/DirectorCurriculumWorkspace";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { directorNavigation, isDirectorRole } from "@/lib/institutional-access/director-routes";

export const dynamic = "force-dynamic";

export default async function DirectorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ disciplina?: string | string[] }> }) {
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
  const allowed = process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE === "true" && authority.capabilities.includes("curriculum.manage")
    ? await (db as any).rpc("curriculo_self_service_allowed_v1",{p_escola_id:escolaId}) : null;
  const canManage = allowed?.data === true && !allowed.error;
  if (canManage) items.push({href:`/escola/${escolaId}/direccao#curriculo`,label:"Currículo",icon:"BookOpen"});
  const searchValue = (await searchParams).disciplina;
  const search = typeof searchValue === "string" ? searchValue.trim().slice(0,80) : "";
  // Only read curriculum data after the same database guard used by the API.
  const data = canManage ? await Promise.all([
    db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).order("ano",{ascending:false}),
    (() => {
      let query=db.from("disciplinas_catalogo").select("id,nome").eq("escola_id",escolaId).order("nome").order("id").limit(51);
      if(search) query=query.ilike("nome",`%${search}%`);
      return query;
    })(),
  ]) : null;
  const title = authority.membershipRole === "diretor_geral" ? "Direcção da escola" : "Direcção pedagógica";

  return <DirectorShell title={title} schoolId={escolaId} items={items}>
        {items.slice(1).map(item=><Link key={item.href} href={item.href} className="mr-2 inline-flex rounded-xl border border-border px-4 py-2 text-sm font-medium text-klasse-green">{item.label}</Link>)}
        {canManage && data && !data.some(r=>r.error) ? <DirectorCurriculumWorkspace schoolId={escolaId}
          years={(data[0].data??[]).flatMap(y=>typeof y.ano==="number"?[{id:y.id,ano:y.ano}]:[])}
          subjects={(data[1].data??[]).slice(0,50).flatMap(d=>d.nome?[{id:d.id,nome:d.nome}]:[])}
          search={search} truncated={(data[1].data?.length??0)>50}/>
        : <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Académico</h2>
          <p className="mt-1 text-sm text-muted-foreground">{canManage ? "Não foi possível carregar o currículo. Actualize a página." : "As funcionalidades disponíveis para o seu perfil aparecem neste espaço."}</p>
        </section>}
  </DirectorShell>;

}

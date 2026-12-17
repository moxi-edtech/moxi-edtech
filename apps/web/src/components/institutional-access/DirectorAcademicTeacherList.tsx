import Link from "next/link";
import {Search} from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {readAcademicTeachers} from "@/lib/professores/academic-read";
import {readPedagogicalTeacherProfile} from "@/lib/professores/pedagogical-profile.server";
import AcademicTeacherCards from "@/components/professores/AcademicTeacherCards";
import PedagogicalTeacherRegistration from "@/components/professores/PedagogicalTeacherRegistration";
import {OperationalTableEmptyState} from "@/components/ui/OperationalTableStates";

const PAGE_SIZE=20;
export default async function DirectorAcademicTeacherList({db,schoolId,query,pageParam,classQuery,canManageWorkload=false,canRegister=false}:{db:SupabaseClient;schoolId:string;query:unknown;pageParam:unknown;classQuery:unknown;canManageWorkload?:boolean;canRegister?:boolean}) {
  const q=typeof query==="string"?query.trim().slice(0,80):"";
  const page=typeof pageParam==="string"&&/^\d{1,3}$/.test(pageParam)?Math.min(501,Math.max(1,Number(pageParam))):1;
  const base="/escola/"+schoolId+"/admin/dashboard";
  const classSearch=typeof classQuery==="string"?classQuery.trim().slice(0,80):"";
  const href=(p:number)=>base+"?"+new URLSearchParams({area:"professores",q,page:String(p),...(classSearch?{turma_q:classSearch}: {})}).toString();
  const [result,profileRelease]=await Promise.all([readAcademicTeachers(db,schoolId,{q,page,pageSize:PAGE_SIZE}).catch(()=>null),canRegister?readPedagogicalTeacherProfile(db,schoolId).catch(()=>null):Promise.resolve(null)]);
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4 md:p-5">
    <header><h2 className="font-semibold text-klasse-green">Corpo docente</h2><p className="mt-1 text-sm text-muted-foreground">Formação, disponibilidade e limites de carga lectiva.</p></header>
    {canRegister&&<PedagogicalTeacherRegistration key={schoolId} schoolId={schoolId} canRecover={profileRelease?.status==="OK"}/>}
    <form method="GET" action={base} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="area" value="professores"/>
      {classSearch&&<input type="hidden" name="turma_q" value={classSearch}/>}
      <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Pesquisar professor</span><input name="q" defaultValue={q} maxLength={80} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
      <button type="submit" className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Search size={16}/>Pesquisar</button>
    </form>
    {!result?<div role="alert" className="space-y-2 text-sm text-muted-foreground"><p>Não foi possível consultar os professores.</p><Link href={href(page)} className="font-semibold text-klasse-green underline">Tentar novamente</Link></div>:<>
      {!result.items.length?<OperationalTableEmptyState title="Nenhum professor encontrado" description="Ajuste a pesquisa ou volte à página anterior."/>:
      <AcademicTeacherCards schoolId={schoolId} items={result.items} canManageWorkload={canManageWorkload} canManageProfile={profileRelease?.status==="OK"}/>}
      <nav aria-label="Paginação de professores" className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Página {page} · {result.items.length} nesta página</span>
        <div className="flex gap-2">{page>1&&<Link className="rounded-xl border border-border px-3 py-2" href={href(page-1)}>Anterior</Link>}{result.page.hasMore&&page<501&&<Link className="rounded-xl border border-border px-3 py-2" href={href(page+1)}>Seguinte</Link>}</div>
      </nav>
    </>}
  </section>;
}

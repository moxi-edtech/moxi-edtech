"use client";

import {useRouter} from "next/navigation";
import {useRef} from "react";
import TeacherAssignmentProposals from "@/components/professores/TeacherAssignmentProposals";

/** Thin host for the existing proposal/confirmation workflow. */
export default function DirectorTeacherAssignmentWorkspace({schoolId,yearId,year,classes,selected,truncated}:{schoolId:string;yearId:string;year:number;classes:{id:string;nome:string}[];selected:string;truncated:boolean}){
 const router=useRouter();
 const closeGuardRef=useRef<(()=>boolean)|null>(null);
 const turma=classes.find(t=>t.id===selected);
 const base="/escola/"+schoolId+"/admin/dashboard";
 return <section className="space-y-4 rounded-xl border border-border bg-card p-4 md:p-5">
  <header><h2 className="font-semibold text-klasse-green">Atribuição de docentes</h2>
    <p className="mt-1 text-sm text-muted-foreground">Ano lectivo {year}. Seleccione uma turma e confirme uma proposta de atribuição.</p></header>
  <form action={base} method="GET" className="flex flex-wrap items-end gap-2" onSubmit={e=>{if(closeGuardRef.current?.())e.preventDefault();}}>
    <input type="hidden" name="area" value="docencia"/>
    <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Turma</span>
     <select name="turma" defaultValue={selected} required className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
      <option value="">Seleccione a turma</option>
      {classes.map(t=><option key={t.id} value={t.id}>{t.nome}</option>)}
     </select>
    </label>
    <button type="submit" className="rounded-xl border border-border px-3 py-2 text-sm font-medium">Consultar</button>
  </form>
  {truncated&&<p role="status" className="text-sm text-muted-foreground">Lista limitada a 200 turmas. Utilize o filtro por nome para localizar outra turma.</p>}
  <form action={base} method="GET" className="flex flex-wrap items-end gap-2" onSubmit={e=>{if(closeGuardRef.current?.())e.preventDefault();}}>
   <input type="hidden" name="area" value="docencia"/>
   <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Pesquisar turma</span><input name="q" maxLength={80} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
   <button type="submit" className="rounded-xl border border-border px-3 py-2 text-sm font-medium">Pesquisar</button>
  </form>
  {!classes.length&&<p className="text-sm text-muted-foreground">Sem turmas activas e abertas disponíveis.</p>}
  {turma&&<TeacherAssignmentProposals key={yearId+":"+turma.id} escolaId={schoolId} yearId={yearId} turma={turma} closeGuardRef={closeGuardRef} onSaved={()=>{if(!closeGuardRef.current?.())router.push(base+"?area=docencia");}}/>}
 </section>;
}

"use client";

import {useRouter} from "next/navigation";
import {useRef} from "react";
import { timetableStateLabels,type TimetablePublicationState } from "@/lib/horarios/timetable-publication-state";
import DirectorTimetableEditor from "./DirectorTimetableEditor";
import DirectorClassManagement,{type ClassChoice,type ClassMetadata} from "./DirectorClassManagement";
import TeacherAssignmentProposals from "@/components/professores/TeacherAssignmentProposals";

/** Thin host for the existing proposal/confirmation workflow. */
export default function DirectorTeacherAssignmentWorkspace({schoolId,yearId,year,classes,selected,truncated,timetable,classManagement,canEditTimetable,area="docencia"}:{schoolId:string;yearId:string;year:number;classes:{id:string;nome:string}[];selected:string;truncated:boolean;area?:"docencia"|"turmas"|"professores"|"horarios";canEditTimetable?:boolean;timetable?:{state:TimetablePublicationState|null;lessonCount:number|null};classManagement?:{choices:ClassChoice[];polos:{id:string;nome:string}[];selected:ClassMetadata|null}}){
 const router=useRouter();
 const closeGuardRef=useRef<(()=>boolean)|null>(null);
 const turma=classes.find(t=>t.id===selected);
 const base="/escola/"+schoolId+"/admin/dashboard";
 return <section className="space-y-4 rounded-xl border border-border bg-card p-4 md:p-5">
  <header><h2 className="font-semibold text-klasse-green">{area==="horarios"?"Horários":area==="turmas"?"Turmas":area==="professores"?"Professores":"Turmas e docência"}</h2>
    <p className="mt-1 text-sm text-muted-foreground">Ano lectivo {year}. {area==="horarios"?"Seleccione a turma para consultar o quadro e editar o horário.":area==="turmas"?"Consulte e organize as turmas do ano lectivo.":"Seleccione uma turma para gerir as atribuições docentes."}</p></header>
  <form action={base} method="GET" className="flex flex-wrap items-end gap-2" onSubmit={e=>{if(closeGuardRef.current?.())e.preventDefault();}}>
    <input type="hidden" name="area" value={area}/>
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
   <input type="hidden" name="area" value={area}/>
   <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Pesquisar turma</span><input name="q" maxLength={80} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
   <button type="submit" className="rounded-xl border border-border px-3 py-2 text-sm font-medium">Pesquisar</button>
  </form>
  {!classes.length&&<p className="text-sm text-muted-foreground">Sem turmas activas e abertas disponíveis.</p>}
  {(area==="docencia"||area==="turmas")&&classManagement&&<DirectorClassManagement key={yearId+":"+selected} schoolId={schoolId} yearId={yearId} year={year} {...classManagement} onSaved={id=>{if(id&&id!==selected)router.push(base+"?area="+area+"&turma="+encodeURIComponent(id));else router.refresh();}}/>}
  {turma&&timetable&&<section className="space-y-1 rounded-xl border border-border p-3 text-sm">
    <h3 className="font-semibold text-klasse-green">Horário da turma</h3>
    <p role="status">{timetable.state?timetableStateLabels[timetable.state]:"Não foi possível confirmar o estado do horário."}</p>
    {timetable.state==="publicado"&&<p className="text-muted-foreground">{timetable.lessonCount==null?"Tempos publicados indisponíveis.":timetable.lessonCount+" tempos registados na versão publicada."}</p>}
  </section>}
  {area==="horarios"&&turma&&canEditTimetable&&<DirectorTimetableEditor key={yearId+":"+turma.id} schoolId={schoolId} yearId={yearId} turmaId={turma.id} onSaved={()=>router.refresh()}/>}
  {(area==="docencia"||area==="professores")&&turma&&<TeacherAssignmentProposals key={yearId+":"+turma.id} escolaId={schoolId} yearId={yearId} turma={turma} closeGuardRef={closeGuardRef} onSaved={()=>{if(!closeGuardRef.current?.())router.push(base+"?area="+area);}}/>}
 </section>;
}

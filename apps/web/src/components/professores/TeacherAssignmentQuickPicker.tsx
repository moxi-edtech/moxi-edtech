"use client";

import React,{useEffect,useRef,useState} from "react";
import {UserCheck} from "lucide-react";
import {jointAssignmentItems,jointAssignmentSchedule,type JointAssignmentItem} from "@/lib/professores/joint-assignment";
import {Button} from "@/components/ui/Button";

import {selectQuickAssignmentProposals,quickAssignmentRequest,teacherConflictLabel,type QuickAssignmentProposal as Proposal} from "@/lib/professores/quick-assignment";
type Props={schoolId:string;yearId:string;turmaId:string;matrixId?:string;canAssign:boolean;canReplace:boolean;onClose:()=>void;onSaved:()=>void;onResolveEligibility?:(matrixId:string)=>void};
const field="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";

/** Contextual, single-subject assignment. All choices and writes use existing institutional contracts. */
export function TeacherAssignmentQuickPicker({schoolId,yearId,turmaId,matrixId,canAssign,canReplace,onClose,onSaved}:Props){
 const [rows,setRows]=useState<Proposal[]>([]);
 const [chosen,setChosen]=useState(matrixId??"");
 const [teacher,setTeacher]=useState("");
 const [search,setSearch]=useState("");
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [joint,setJoint]=useState<JointAssignmentItem[]|null>(null);
 const [conflict,setConflict]=useState(false);
 const [reload,setReload]=useState(0);
 const writeLock=useRef(false);
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[]);
 useEffect(()=>{
  const controller=new AbortController();
  setRows([]);setTeacher("");setChosen(matrixId??"");setError("");setConflict(false);setJoint(null);setLoading(true);
  if(!canAssign&&!canReplace){setLoading(false);return ()=>controller.abort();}
  void (async()=>{
   try{
    const query=new URLSearchParams({year:yearId,turma:turmaId,...(matrixId?{matrix:matrixId}:{})});
    const res=await fetch(`/api/escola/${encodeURIComponent(schoolId)}/admin/setup/teacher-proposals?${query}`,{cache:"no-store",signal:controller.signal});
    const body=await res.json().catch(()=>null);
    if(!res.ok)throw new Error(body?.error||"Não foi possível consultar os docentes.");
    const visible=selectQuickAssignmentProposals(body,{schoolId,yearId,turmaId,matrixId,canAssign,canReplace});
    if(!controller.signal.aborted){setRows(visible);setChosen(matrixId??(visible.length===1?visible[0].matrixId:""));}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar os docentes.");}
   finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return ()=>controller.abort();
 },[schoolId,yearId,turmaId,matrixId,canAssign,canReplace,reload]);
 const row=rows.find(item=>item.matrixId===chosen);
 const candidates=row?.candidates.filter(c=>c.professorId!==row.currentProfessorId)??[];
 const visibleCandidates=candidates.filter(c=>c.name.toLocaleLowerCase("pt").includes(search.trim().toLocaleLowerCase("pt"))||c.profileId===teacher);
 const selected=candidates.find(c=>c.profileId===teacher);
 async function save(confirmed?:JointAssignmentItem[]){
  if(writeLock.current||loading||!row||!selected||(row.currentProfessorId&&selected.timetableConflict)||(row.currentProfessorId?!canReplace:!canAssign))return;
  writeLock.current=true;setSaving(true);setError("");setJoint(null);setConflict(false);
  let committed=false;
  try{
   const {url,body}=quickAssignmentRequest({schoolId,yearId,turmaId,matrixId,canAssign,canReplace},row,selected.profileId,confirmed);
   const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   const result=await response.json().catch(()=>null);
   if(response.status===409&&result?.code==="TIMETABLE_CONFLICT"){
    setConflict(true);setJoint(jointAssignmentItems(result.aula_conjunta));return;
   }
   if(!response.ok||result?.ok!==true)throw new Error(result?.error||"Não foi possível guardar a atribuição. Actualize os docentes antes de tentar novamente.");
   committed=true;
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a atribuição.");setRows([]);setTeacher("");}
  finally{writeLock.current=false;setSaving(false);}
  if(committed)onSaved();
 }
 return <section className="space-y-3 rounded-xl border border-border bg-card p-3" aria-label="Atribuição docente rápida">
   <h3 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-sm font-semibold text-foreground"><UserCheck size={16}/> {row?.currentProfessorId?"Trocar professor":"Atribuir docente"}</h3>
   {loading?<p role="status" className="text-sm text-muted-foreground">A consultar professores…</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!rows.length?<p className="text-sm text-muted-foreground">Não há atribuições disponíveis para esta disciplina. Confirme o vínculo da turma e das disciplinas.</p>:<>
    {!matrixId&&rows.length>1&&<label className="block space-y-1 text-sm font-medium">Disciplina<select className={field} value={chosen} disabled={saving} onChange={e=>{setChosen(e.target.value);setTeacher("");setJoint(null);setConflict(false);}}><option value="">Seleccione a disciplina</option>{rows.map(item=><option key={item.matrixId} value={item.matrixId}>{item.subject}</option>)}</select></label>}
    {row&&<>
     <p className="text-sm font-medium">{row.subject}{row.weeklyPeriods!=null?" · "+row.weeklyPeriods+" tempos/semana":""}</p>
     {row.currentProfessorId&&<p className="text-sm text-muted-foreground">Actual: {row.currentProfessorName??"Docente atribuído"}</p>}
     <label className="block space-y-1 text-sm font-medium">Pesquisar professor<input value={search} onChange={e=>setSearch(e.target.value)} className={field} placeholder="Nome do professor"/></label>
     <label className="block space-y-1 text-sm font-medium">Professor<select aria-label="Professor" className={field} value={teacher} disabled={saving||!candidates.length} onChange={e=>{setTeacher(e.target.value);setJoint(null);setConflict(false);}}><option value="">Seleccione um professor</option>{visibleCandidates.map(c=><option key={c.professorId} value={c.profileId} disabled={Boolean(row.currentProfessorId&&c.timetableConflict)}>{c.name}{c.timetableConflict?" — "+teacherConflictLabel(c):""}</option>)}</select></label>
     {(conflict||selected?.timetableConflict)&&<p role="status" className="text-sm text-destructive">{teacherConflictLabel(selected)}</p>}
     {joint&&<p className="text-sm text-muted-foreground">{jointAssignmentSchedule(joint)}</p>}
     {!candidates.length&&<p className="text-sm text-muted-foreground">Nenhum professor activo disponível para esta atribuição.</p>}
     {row.synchronizesOfficial&&<p className="text-xs text-muted-foreground">Actualiza o horário oficial, mantendo os tempos e salas.</p>}
    </>}
   </>}

   <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>{error&&<Button variant="outline" disabled={saving||loading} onClick={()=>setReload(n=>n+1)}>Actualizar docentes</Button>}{conflict&&<Button variant="outline" disabled={saving} onClick={()=>{setTeacher("");setJoint(null);setConflict(false);}}>Trocar professor</Button>}{(!conflict||joint)&&<Button tone="gold" loading={saving} disabled={loading||saving||!selected||!!(row?.currentProfessorId&&selected.timetableConflict)} onClick={()=>void save(joint??undefined)}>{joint?"Confirmar aula conjunta":row?.currentProfessorId?"Trocar professor":selected?.timetableConflict?"Ver opções":"Atribuir professor"}</Button>}</div>
 </section>;
}

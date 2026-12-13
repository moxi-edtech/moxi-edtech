"use client";

import React,{useEffect,useRef,useState} from "react";
import {UserCheck} from "lucide-react";
import {Button} from "@/components/ui/Button";

type Candidate={professorId:string;profileId:string;name:string};
type Proposal={matrixId:string;subject:string;weeklyPeriods:number|null;candidates:Candidate[];currentProfessorId?:string;currentProfessorName?:string|null;synchronizesOfficial?:boolean};
type Props={schoolId:string;yearId:string;turmaId:string;matrixId?:string;canAssign:boolean;canReplace:boolean;onClose:()=>void;onSaved:()=>void};
const field="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";

function isProposal(value:unknown):value is Proposal{
 if(!value||typeof value!=="object")return false;
 const row=value as Partial<Proposal>;
 return typeof row.matrixId==="string"&&typeof row.subject==="string"&&Array.isArray(row.candidates)&&row.candidates.every(c=>c&&typeof c.professorId==="string"&&typeof c.profileId==="string"&&typeof c.name==="string");
}

/** Contextual, single-subject assignment. All eligibility and writes use existing institutional contracts. */
export function TeacherAssignmentQuickPicker({schoolId,yearId,turmaId,matrixId,canAssign,canReplace,onClose,onSaved}:Props){
 const [rows,setRows]=useState<Proposal[]>([]);
 const [chosen,setChosen]=useState(matrixId??"");
 const [teacher,setTeacher]=useState("");
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [reload,setReload]=useState(0);
 const writeLock=useRef(false);
 useEffect(()=>{
  const controller=new AbortController();
  setRows([]);setTeacher("");setChosen(matrixId??"");setError("");setLoading(true);
  if(!canAssign&&!canReplace){setLoading(false);return ()=>controller.abort();}
  void (async()=>{
   try{
    const query=new URLSearchParams({year:yearId,turma:turmaId});
    const res=await fetch(`/api/escola/${encodeURIComponent(schoolId)}/admin/setup/teacher-proposals?${query}`,{cache:"no-store",signal:controller.signal});
    const body=await res.json().catch(()=>null);
    if(!res.ok||body?.ok!==true||body.turmaId!==turmaId||body.yearId!==yearId||!Array.isArray(body.items))throw new Error(body?.error||"Não foi possível consultar os docentes.");
    const eligible=[...body.items,...(Array.isArray(body.assignedItems)?body.assignedItems:[])].filter(isProposal).filter(row=>row.currentProfessorId?canReplace:canAssign);
    const visible=matrixId?eligible.filter(row=>row.matrixId===matrixId):eligible;
    if(new Set(visible.map(row=>row.matrixId)).size!==visible.length)throw new Error("Não foi possível confirmar a disciplina.");
    if(!controller.signal.aborted){setRows(visible);setChosen(matrixId??(visible.length===1?visible[0].matrixId:""));}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar os docentes.");}
   finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return ()=>controller.abort();
 },[schoolId,yearId,turmaId,matrixId,canAssign,canReplace,reload]);
 const row=rows.find(item=>item.matrixId===chosen);
 const candidates=row?.candidates.filter(c=>c.professorId!==row.currentProfessorId)??[];
 const selected=candidates.find(c=>c.profileId===teacher);
 async function save(){
  if(writeLock.current||loading||!row||!selected||(row.currentProfessorId?!canReplace:!canAssign))return;
  writeLock.current=true;setSaving(true);setError("");
  let committed=false;
  try{
   const school=encodeURIComponent(schoolId);
   const url=row.currentProfessorId?`/api/escolas/${school}/professores/trocar-atribuicao`:`/api/escolas/${school}/turmas/${encodeURIComponent(turmaId)}/atribuir-professor`;
   const body=row.currentProfessorId?{turma_id:turmaId,curso_matriz_id:row.matrixId,professor_anterior_id:row.currentProfessorId,professor_novo_user_id:selected.profileId}:{curso_matriz_id:row.matrixId,professor_user_id:selected.profileId,replace_existing:false,proposal_year_id:yearId};
   const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   const result=await response.json().catch(()=>null);
   if(!response.ok||result?.ok!==true)throw new Error(result?.error||"Não foi possível guardar a atribuição. Actualize os docentes antes de tentar novamente.");
   committed=true;
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a atribuição.");setRows([]);setTeacher("");}
  finally{writeLock.current=false;setSaving(false);}
  if(committed)onSaved();
 }
 return <section className="space-y-3 rounded-xl border border-border bg-card p-3" aria-label="Atribuição docente rápida">
   <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground"><UserCheck size={16}/> {row?.currentProfessorId?"Trocar professor":"Atribuir docente"}</h3>
   {loading?<p role="status" className="text-sm text-muted-foreground">A consultar docentes elegíveis…</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!rows.length?<p className="text-sm text-muted-foreground">Não há atribuições disponíveis para esta disciplina. Reveja os vínculos, competências e turnos registados.</p>:<>
    {!matrixId&&rows.length>1&&<label className="block space-y-1 text-sm font-medium">Disciplina<select className={field} value={chosen} disabled={saving} onChange={e=>{setChosen(e.target.value);setTeacher("");}}><option value="">Seleccione a disciplina</option>{rows.map(item=><option key={item.matrixId} value={item.matrixId}>{item.subject}</option>)}</select></label>}
    {row&&<>
     <p className="text-sm font-medium">{row.subject}{row.weeklyPeriods!=null?" · "+row.weeklyPeriods+" tempos/semana":""}</p>
     {row.currentProfessorId&&<p className="text-sm text-muted-foreground">Actual: {row.currentProfessorName??"Docente atribuído"}</p>}
     <label className="block space-y-1 text-sm font-medium">Professor<select className={field} value={teacher} disabled={saving||!candidates.length} onChange={e=>setTeacher(e.target.value)}><option value="">Seleccione um professor</option>{candidates.map(c=><option key={c.professorId} value={c.profileId}>{c.name}</option>)}</select></label>
     {!candidates.length&&<p className="text-sm text-muted-foreground">Nenhum docente com competência e turno confirmados. Actualize as competências ou a disponibilidade na gestão de professores.</p>}
     {row.synchronizesOfficial&&<p className="text-xs text-muted-foreground">A atribuição actualizará os vínculos do horário oficial, mantendo os tempos e salas, se não houver conflitos.</p>}
    </>}
   </>}
   <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>{error&&<Button variant="outline" disabled={saving||loading} onClick={()=>setReload(n=>n+1)}>Actualizar docentes</Button>}<Button tone="gold" loading={saving} disabled={loading||saving||!selected} onClick={()=>void save()}>{row?.currentProfessorId?"Trocar professor":"Atribuir professor"}</Button></div>
 </section>;
}

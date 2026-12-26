"use client";

import React,{useEffect,useRef,useState} from "react";
import {jointRepairPlan,type JointRepairPlan,jointAssignmentItems,jointAssignmentGroups,type JointAssignmentLabels,type JointAssignmentItem} from "@/lib/professores/joint-assignment";
import {Button} from "@/components/ui/Button";
import {JointRepairChanges} from "./JointRepairChanges";

import {selectQuickAssignmentProposals,quickAssignmentRequest,teacherConflictLabel,type QuickAssignmentProposal as Proposal} from "@/lib/professores/quick-assignment";
type Props={schoolId:string;yearId:string;turmaId:string;matrixId?:string;canAssign:boolean;canReplace:boolean;onClose:()=>void;onSaved:()=>void;onResolveEligibility?:(matrixId:string)=>void};
const field="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";

/** Contextual, single-subject assignment. All choices and writes use existing institutional contracts. */
export function TeacherAssignmentQuickPicker({schoolId,yearId,turmaId,matrixId,canAssign,canReplace,onClose,onSaved}:Props){
 const [rows,setRows]=useState<Proposal[]>([]);
 const [chosen,setChosen]=useState(matrixId??"");
 const [teacher,setTeacher]=useState("");
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [joint,setJoint]=useState<JointAssignmentItem[]|null>(null);
 const [repair,setRepair]=useState<JointRepairPlan|null>(null);
 const [jointLabels,setJointLabels]=useState<JointAssignmentLabels>({});
 const [conflict,setConflict]=useState(false);
 const [checking,setChecking]=useState(false);
 const [previewError,setPreviewError]=useState(false);
 const [previewRetry,setPreviewRetry]=useState(0);
 const [reload,setReload]=useState(0);
 const writeLock=useRef(false);
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[]);
 useEffect(()=>{
  const controller=new AbortController();
  setRows([]);setTeacher("");setChosen(matrixId??"");setError("");setConflict(false);setJoint(null);setRepair(null);setChecking(false);setPreviewError(false);setPreviewRetry(0);setLoading(true);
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
 const selected=candidates.find(c=>c.profileId===teacher);
 // A flagged first assignment only opens the existing read-only preview contract.
 // A changed selection aborts the old preview; only an explicit click confirms it.
 useEffect(()=>{
  if(!row||row.currentProfessorId||!selected||(!selected.timetableConflict&&previewRetry===0)||!canAssign)return;
  const controller=new AbortController();
  setChecking(true);setPreviewError(false);
  void (async()=>{
   try{
    const {url,body}=quickAssignmentRequest({schoolId,yearId,turmaId,matrixId,canAssign,canReplace},row,selected.profileId);
    // All retries here are read-only, including conflicts that only appeared at confirmation.
    const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,apenas_verificar_conflito:true}),signal:controller.signal});
    const result=await response.json().catch(()=>null);
    if(response.status!==409||result?.code!=="TIMETABLE_CONFLICT")throw new Error();
    if(!controller.signal.aborted){setConflict(true);setJoint(jointAssignmentItems(result.aula_conjunta));setRepair(jointRepairPlan(result.ajuste_conjunto));setJointLabels(result.aula_conjunta_rotulos??{});}
   }catch{if(!controller.signal.aborted)setPreviewError(true);}
   finally{if(!controller.signal.aborted)setChecking(false);}
  })();
  return ()=>controller.abort();
 },[row,selected,schoolId,yearId,turmaId,matrixId,canAssign,canReplace,previewRetry]);
 function selectTeacher(profileId:string){
  setTeacher(profileId);setJoint(null);setRepair(null);setConflict(false);setChecking(false);setPreviewError(false);setPreviewRetry(0);
 }
 async function save(confirmed?:JointAssignmentItem[], repairConfirmation?:string){
  if(writeLock.current||loading||!row||!selected||(selected.timetableConflict&&!confirmed&&!repairConfirmation)||(row.currentProfessorId&&(confirmed||repairConfirmation))||(row.currentProfessorId?!canReplace:!canAssign))return;
  writeLock.current=true;setSaving(true);setError("");setJoint(null);setRepair(null);setConflict(false);
  let committed=false;
  try{
   const {url,body}=quickAssignmentRequest({schoolId,yearId,turmaId,matrixId,canAssign,canReplace},row,selected.profileId,confirmed);
   const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(repairConfirmation ? {...body,aula_conjunta:undefined,apenas_verificar_conflito:undefined,proposal_year_id:undefined,confirmacao_ajuste_conjunto:repairConfirmation} : body)});
   const result=await response.json().catch(()=>null);
   if(response.status===409&&result?.code==="TIMETABLE_CONFLICT"){
    setConflict(true);setJoint(jointAssignmentItems(result.aula_conjunta));setRepair(jointRepairPlan(result.ajuste_conjunto));setJointLabels(result.aula_conjunta_rotulos??{});
    if(confirmed||repairConfirmation)setPreviewError(true);
    return;
   }
   if(!response.ok||result?.ok!==true)throw new Error(result?.error||"Não foi possível guardar a atribuição. Actualize os docentes antes de tentar novamente.");
   committed=true;
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a atribuição.");setRows([]);setTeacher("");}
  finally{writeLock.current=false;setSaving(false);}
  if(committed)onSaved();
 }
 const blocked=conflict||!!selected?.timetableConflict;
 return <section className="space-y-2 rounded-xl border border-border bg-card p-2.5" aria-label="Atribuição docente rápida">
   <h3 ref={heading} tabIndex={-1} className="sr-only">{row?.currentProfessorId?"Trocar professor":"Atribuir docente"}</h3>
   {loading?<p role="status" className="text-sm text-muted-foreground">A consultar professores…</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!rows.length?<p className="text-sm text-muted-foreground">Não há disciplinas disponíveis para esta atribuição.</p>:<>
    {!matrixId&&rows.length>1&&<label className="block space-y-1 text-sm font-medium">Disciplina<select className={field} value={chosen} disabled={saving} onChange={e=>{setChosen(e.target.value);selectTeacher("");}}><option value="">Seleccione a disciplina</option>{rows.map(item=><option key={item.matrixId} value={item.matrixId}>{item.subject}</option>)}</select></label>}
    {row&&<>
     <label className="block">
      <span className="sr-only">Professor</span>
      <select aria-label="Professor" className={field} value={teacher} disabled={saving||!candidates.length} onChange={e=>selectTeacher(e.target.value)}>
       <option value="">Seleccione um professor</option>
       {candidates.map(c=><option key={c.professorId} value={c.profileId}>{c.name}</option>)}
      </select>
     </label>
     {checking?<p role="status" className="text-sm text-muted-foreground">A verificar aula conjunta…</p>:joint?<ul className="space-y-1 text-sm text-muted-foreground">{jointAssignmentGroups(joint,jointLabels).map(group=><li key={group.id}><strong className="font-medium text-foreground">{group.label}</strong><br/>{group.times}</li>)}</ul>:blocked&&!previewError?<p role="status" className="text-sm text-destructive">{teacherConflictLabel(selected)} Não há um ajuste automático disponível. Volte ao quadro para ajustar os tempos ou escolha outro professor.</p>:null}
     {repair&&!checking&&!previewError&&<JointRepairChanges plan={repair}/>}
     {previewError&&<p role="status" className="text-sm text-destructive">A aula conjunta não foi guardada. Actualize a proposta antes de confirmar.</p>}
     {!candidates.length&&<p className="text-sm text-muted-foreground">Nenhum professor activo disponível.</p>}
    </>}
   </>}
   <div className="flex flex-wrap justify-end gap-2">
    <Button variant="outline" disabled={saving} onClick={onClose}>{blocked || previewError ? "Voltar ao quadro" : "Cancelar"}</Button>
    {error&&<Button variant="outline" disabled={saving||loading} onClick={()=>setReload(n=>n+1)}>Actualizar docentes</Button>}
    {previewError&&selected&&!row?.currentProfessorId&&<Button variant="outline" disabled={saving||checking} onClick={()=>setPreviewRetry(n=>n+1)}>Actualizar proposta</Button>}
    {(!blocked||joint)&&!previewError&&<Button tone="gold" loading={saving} disabled={loading||checking||saving||!selected} onClick={()=>void save(joint??undefined,repair?.confirmation)}>{repair?.alteracoes.length?"Juntar e ajustar":joint?"Confirmar aula conjunta":row?.currentProfessorId?"Trocar professor":"Atribuir professor"}</Button>}
   </div>
 </section>;
}

"use client";
import React,{useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {QuickEditorFrame,quickField,quickRequest,quickJSON} from "@/components/escola/horarios/QuickEditorFrame";
type Teacher={profile_id:string;nome_completo:string;turnos_disponiveis?:string[]|null};
export function TeacherEligibilityQuickEditor({schoolId,actorId,yearId,turmaId,matrixId,subject,turno,onSaved,onClose,onBusyChange}:{schoolId:string;actorId:string;yearId:string;turmaId:string;matrixId:string;subject:string;turno:string;onSaved:()=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const [page,setPage]=useState(0),[more,setMore]=useState(false),[rows,setRows]=useState<Teacher[]>([]),[selected,setSelected]=useState("");
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);const {online}=useOfflineStatus();
 const endpoint=`/api/escolas/${encodeURIComponent(schoolId)}/horarios/teacher-eligibility`;
 const query=new URLSearchParams({actor_id:actorId,year_id:yearId,turma_id:turmaId,matrix_id:matrixId,page:String(page)}).toString();
 useEffect(()=>{const controller=new AbortController();setLoading(true);setRows([]);setSelected("");setError("");void quickRequest(endpoint+"?"+query,{signal:controller.signal}).then(result=>{
  if(controller.signal.aborted)return;
  if(!Array.isArray(result.items))throw new Error("Lista de docentes indisponível.");
  setRows(result.items);setMore(result.hasMore===true);
 }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Falha ao consultar docentes.");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[endpoint,query]);
 const teacher=rows.find(r=>r.profile_id===selected);
 async function save(){
  if(lock.current||!online||!teacher)return;
  lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   await quickRequest(endpoint,quickJSON({actor_id:actorId,year_id:yearId,turma_id:turmaId,matrix_id:matrixId,profile_id:teacher.profile_id}));
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Competência e disponibilidade" busy={busy} error={error} onClose={onClose}>
 <p className="font-medium">{subject} · {turno}</p>
 {loading?<p role="status">A consultar docentes…</p>:<><label>Docente<select className={quickField} disabled={busy} value={selected} onChange={e=>{setSelected(e.target.value);setConfirmed(false);}}><option value="">Seleccione um docente</option>{rows.map(r=><option key={r.profile_id} value={r.profile_id}>{r.nome_completo}</option>)}</select></label>{(page>0||more)&&<div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>Anterior</Button><Button size="sm" variant="outline" disabled={busy||!more} onClick={()=>setPage(n=>n+1)}>Seguinte</Button></div>}{teacher&&<><p className="text-muted-foreground">Turnos actuais: {teacher.turnos_disponiveis?.join(", ")||"Por confirmar"}</p><p className="text-muted-foreground">Ao guardar, confirma a competência nesta disciplina e a disponibilidade no turno seleccionado. As competências anteriores permanecem.</p></>}</>}
 <div className="flex justify-end"><Button tone="gold" disabled={!teacher||!confirmed||!online||busy||loading} loading={busy} onClick={()=>void save()}>Confirmar e guardar</Button></div>
 </QuickEditorFrame>;
}

"use client";
import React,{useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {fetchCurriculumRows} from "@/lib/academico/curriculum-class-client";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import {QuickEditorFrame,quickField,quickRequest,quickJSON} from "./QuickEditorFrame";
type Row={id:string;disciplina_id:string;nome:string;classe_id:string;curso_id:string;curriculo_id:string;curriculo_status:string;carga_horaria_semanal?:number|null};
export function TeachingLoadQuickEditor({schoolId,yearId,courseId,classId,matrixId,onSaved,onReview,onClose,onBusyChange}:{schoolId:string;yearId:string;courseId:string;classId:string;matrixId:string;onSaved:()=>void;onReview:()=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const [row,setRow]=useState<Row|null>(null);const [value,setValue]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);const [saved,setSaved]=useState(false);const lock=useRef(false);const {online}=useOfflineStatus();
 useEffect(()=>{const controller=new AbortController();void fetchCurriculumRows(schoolId,courseId,yearId,classId,controller.signal).then((all:Row[])=>{
  if(controller.signal.aborted)return;const source=all.find(r=>r.id===matrixId&&r.classe_id===classId&&r.curso_id===courseId&&["draft","published"].includes(r.curriculo_status));
  if(!source)throw new Error("Disciplina não pertence à classe actual.");
  const drafts=all.filter(r=>r.classe_id===classId&&r.curso_id===courseId&&r.disciplina_id===source.disciplina_id&&r.curriculo_status==="draft");
  if(drafts.length>1)throw new Error("Existem rascunhos concorrentes. Reveja o currículo.");
  const target=drafts[0]??source;setRow(target);setValue(String(target.carga_horaria_semanal??""));
 }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar a disciplina.");});return()=>controller.abort();},[schoolId,courseId,yearId,classId,matrixId]);
 async function save(){
  const n=Number(value);if(!row||lock.current||!online||!Number.isInteger(n)||n<1||n>112)return;
  lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   await quickRequest(`/api/escolas/${encodeURIComponent(schoolId)}/disciplinas/${encodeURIComponent(row.id)}`,quickJSON({carga_horaria_semanal:n,carga_horaria:n,expected_ano_letivo_id:yearId,expected_curriculo_id:row.curriculo_id,prepare_load_draft:row.curriculo_status==="published"},"PUT"));
   const all:Row[]=await fetchCurriculumRows(schoolId,courseId,yearId,classId);
   const matches=all.filter(r=>r.classe_id===classId&&r.curso_id===courseId&&r.disciplina_id===row.disciplina_id&&r.curriculo_status==="draft");
   if(matches.length!==1||matches[0].carga_horaria_semanal!==n)throw new Error("Alteração ainda não confirmada. Reveja o currículo antes de repetir.");
   invalidateSetupStateCache(schoolId);setRow(matches[0]);setSaved(true);onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Falha ao guardar carga.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Carga lectiva da disciplina" busy={busy} error={error} onClose={onClose}>
 {row?<><p className="font-medium">{row.nome}</p><p className="text-muted-foreground">A alteração é da classe inteira. Fica guardada em rascunho curricular até à publicação autorizada.</p><label>Tempos semanais<input type="number" min={1} max={112} step={1} className={quickField} disabled={busy} value={value} onChange={e=>{setValue(e.target.value);setSaved(false);}}/></label>{saved&&<p role="status" className="text-klasse-green">Carga guardada no rascunho curricular.</p>}<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={onReview}>Rever e publicar currículo</Button><Button tone="gold" loading={busy} disabled={busy||!online||saved||!Number.isInteger(Number(value))||Number(value)<1||Number(value)>112} onClick={()=>void save()}>Guardar carga</Button></div></>:!error?<p role="status">A consultar currículo…</p>:<Button variant="outline" onClick={onReview}>Rever currículo</Button>}
 </QuickEditorFrame>;
}

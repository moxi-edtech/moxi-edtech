"use client";
import React,{useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {fetchCurriculumRows} from "@/lib/academico/curriculum-class-client";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import {QuickEditorFrame,quickField,quickRequest,quickJSON} from "./QuickEditorFrame";
type Row={id:string;disciplina_id:string;nome:string;classe_id:string;curso_id:string;curriculo_id:string;curriculo_status:string;carga_horaria_semanal?:number|null};
export function TeachingLoadQuickEditor({schoolId,actorId,yearId,courseId,classId,matrixId,onSaved,onClose,onBusyChange}:{schoolId:string;actorId:string;yearId:string;courseId:string;classId:string;matrixId:string;onSaved:()=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const [row,setRow]=useState<Row|null>(null);const [value,setValue]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);const [refresh,setRefresh]=useState(0);
 const lock=useRef(false);const {online}=useOfflineStatus();
 useEffect(()=>{const controller=new AbortController();setRow(null);setError("");
  void fetchCurriculumRows(schoolId,courseId,yearId,classId,controller.signal).then((all:Row[])=>{
   if(controller.signal.aborted)return;
   const official=all.filter(r=>r.id===matrixId&&r.classe_id===classId&&r.curso_id===courseId&&r.curriculo_status==="published");
   if(official.length!==1||!official[0].curriculo_id)throw new Error("O currículo oficial mudou. Reabra o quadro para consultar a disciplina.");
   setRow(official[0]);setValue(String(official[0].carga_horaria_semanal??""));
  }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar a disciplina.");});return()=>controller.abort();
 },[schoolId,courseId,yearId,classId,matrixId,refresh]);
 const n=Number(value);
 async function save(){
  if(!row||lock.current||!online||!Number.isInteger(n)||n<1||n>40)return;
  lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   const result=await quickRequest(`/api/escolas/${encodeURIComponent(schoolId)}/disciplinas/atomic-edit`,quickJSON({action:"load",actorId,anoLetivoId:yearId,cursoId:courseId,classeId:classId,matrixId:row.id,curriculumId:row.curriculo_id,carga:n}));
   if(result.data?.unchanged!==true&&(result.data?.unchanged!==false||typeof result.data?.publishedId!=="string"))throw new Error("Aplicação não confirmada. Actualize o quadro antes de repetir.");
   invalidateSetupStateCache(schoolId);onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível aplicar a carga.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Carga lectiva da disciplina" busy={busy} error={error} onClose={onClose}>
 {row?<><p className="font-medium">{row.nome}</p><p className="text-muted-foreground">Aplica apenas esta carga à classe. As outras alterações curriculares continuam pendentes; o horário oficial não é republicado.</p><label>Tempos semanais<input type="number" min={1} max={40} step={1} className={quickField} disabled={busy} value={value} onChange={e=>setValue(e.target.value)}/></label><div className="flex justify-end"><Button tone="gold" loading={busy} disabled={busy||!online||!Number.isInteger(n)||n<1||n>40} onClick={()=>void save()}>Guardar e aplicar</Button></div></>:!error?<p role="status">A consultar carga oficial…</p>:<Button variant="outline" disabled={busy||!online} onClick={()=>setRefresh(v=>v+1)}>Actualizar</Button>}
 </QuickEditorFrame>;
}

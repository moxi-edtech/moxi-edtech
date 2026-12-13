"use client";
import {useCallback,useEffect,useState,type MutableRefObject} from "react";
import {HorariosWorkspace} from "@/components/escola/horarios/HorariosWorkspace";
import DirectorTimetableEditor from "./DirectorTimetableEditor";
import type {ComponentProps} from "react";

type Roster=ComponentProps<typeof HorariosWorkspace>["turmas"];
type Snapshot={year:{id:string};items:Roster};
export default function DirectorTimetableModalWorkspace({escolaId,closeGuardRef}:{escolaId:string;closeGuardRef:MutableRefObject<(()=>boolean)|null>}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [error,setError]=useState<string|null>(null);
 const [loading,setLoading]=useState(true);
 const [selected,setSelected]=useState<string|null>(null);
 const [revision,setRevision]=useState(0);
 const reload=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setError(null);
  fetch(`/api/escolas/${encodeURIComponent(escolaId)}/horarios/overview`,{cache:"no-store",signal:controller.signal})
  .then(async response=>{
    const body=await response.json();
    if(!response.ok||!body.ok||typeof body.year?.id!=="string"||!Array.isArray(body.items))throw new Error(body.error||"Horários indisponíveis.");
    if(!controller.signal.aborted)setSnapshot({year:body.year,items:body.items});
  }).catch(e=>{if(!controller.signal.aborted){setSnapshot(null);setError(e instanceof Error?e.message:"Horários indisponíveis.");}})
  .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[escolaId,revision]);
 const turma=snapshot?.items.find(t=>t.id===selected);
 if(selected&&turma&&snapshot)return <div className="space-y-4">
  <button type="button" className="text-sm font-semibold text-klasse-green underline" onClick={()=>{if(!closeGuardRef.current?.())setSelected(null);}}>Voltar aos horários</button>
  <h3 className="text-base font-semibold">{turma.nome??turma.turma_nome??"Turma"}</h3>
  <DirectorTimetableEditor key={snapshot.year.id+":"+turma.id} schoolId={escolaId} yearId={snapshot.year.id} turmaId={turma.id} closeGuardRef={closeGuardRef} onSaved={reload} initialOpen/>
 </div>;
 return <HorariosWorkspace turmas={snapshot?.items??[]} loading={loading} error={error} onRefresh={reload} onOpen={setSelected}/>;
}

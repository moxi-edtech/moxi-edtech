"use client";
import React,{useRef,useState} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {QuickEditorFrame,quickField,quickJSON,quickRequest} from "./QuickEditorFrame";
import {JANELA_LABEL,normalizarJanela,turnoIdDaTurma,TURNO_OPOSTO,type JanelaDisciplina} from "@/lib/horarios/janela-disciplina";

export type WindowSubjectOption={id:string;cursoMatrizId:string|null;disciplina:string;janelaHorario?:string|null};

/** Per-offering timetable window. Persists through the canonical Core RPC; never local-only. */
export function SubjectWindowQuickEditor({schoolId,yearId,turmaId,turno,subjects,onSaved,onClose,onBusyChange}:{
 schoolId:string;yearId:string;turmaId:string;turno:string;
 subjects:WindowSubjectOption[];onSaved:()=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void;
}){
 const homeTurno=turnoIdDaTurma(turno);
 const options=subjects.filter((s):s is WindowSubjectOption & {cursoMatrizId:string}=>Boolean(s.cursoMatrizId));
 const [matrixId,setMatrixId]=useState(options[0]?.cursoMatrizId??"");
 const selected=options.find((s)=>s.cursoMatrizId===matrixId);
 const [janela,setJanela]=useState<JanelaDisciplina>(normalizarJanela(options[0]?.janelaHorario));
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const lock=useRef(false);
 const {online}=useOfflineStatus();
 const choose=(nextMatrix:string)=>{
   setMatrixId(nextMatrix);setError("");
   setJanela(normalizarJanela(options.find((s)=>s.cursoMatrizId===nextMatrix)?.janelaHorario));
 };
 async function save(){
  if(lock.current||!online||!matrixId)return;
  lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   await quickRequest(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/janela-disciplina`,quickJSON({turma_id:turmaId,ano_letivo_id:yearId,curso_matriz_id:matrixId,janela_horario:janela}));
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar a janela de horário.");}
  finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Janelas das disciplinas" busy={busy} error={error} onClose={onClose}>
  {!options.length?<p className="text-muted-foreground">Nenhuma disciplina com oferta curricular neste ano.</p>:<>
   <p className="text-muted-foreground">Define onde cada disciplina pode ser colocada. O horário publicado não muda até publicar uma nova versão.</p>
   {options.length>1&&<label className="block font-medium">Disciplina<select className={quickField} disabled={busy} value={matrixId} onChange={(event)=>choose(event.target.value)}>{options.map((s)=><option key={s.cursoMatrizId} value={s.cursoMatrizId}>{s.disciplina}</option>)}</select></label>}
   {selected&&<p className="font-medium">{selected.disciplina}</p>}
   <label className="block font-medium">Janela de horário<select className={quickField} disabled={busy} value={janela} onChange={(event)=>setJanela(event.target.value as JanelaDisciplina)}>
    {(Object.keys(JANELA_LABEL) as JanelaDisciplina[]).filter(value=>value!=="turno_oposto"||!!(homeTurno&&TURNO_OPOSTO[homeTurno])).map((value)=><option key={value} value={value}>{JANELA_LABEL[value]}</option>)}
   </select></label>
   <div className="flex justify-end"><Button tone="gold" loading={busy} disabled={busy||!online||!matrixId} onClick={()=>void save()}>Guardar janela</Button></div>
  </>}
 </QuickEditorFrame>;
}

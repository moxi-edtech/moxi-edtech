"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {ProfessorGroupedAttendanceWorkspace} from "./ProfessorGroupedAttendanceWorkspace";
import {parseCapturedGroupedAttendance,type CapturedGroupedAttendance} from "@/lib/professor/shared-attendance-ui";

const luandaDate=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const hour=(value:string)=>{
 const ts=new Date(value);
 return Number.isNaN(ts.getTime())?"":new Intl.DateTimeFormat("pt-PT",{timeZone:"Africa/Luanda",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(ts);
};
const button="min-h-11 rounded-lg border border-border px-3 text-sm font-medium disabled:opacity-50";

export function ProfessorSharedAttendanceRecovery(){
 const [day,setDay]=useState(luandaDate);
 const [rows,setRows]=useState<CapturedGroupedAttendance[]|null>(null);
 const [selected,setSelected]=useState<CapturedGroupedAttendance|null>(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const inflight=useRef<AbortController|null>(null);
 const dateId="professor-captured-attendance-date";
 useEffect(()=>()=>inflight.current?.abort(),[]);
 async function list(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>luandaDate()||inflight.current)return;
  const controller=new AbortController();inflight.current=controller;
  setLoading(true);setRows(null);setSelected(null);setError("");
  try{
   const response=await fetch("/api/professor/presencas/conjuntas/resolver",{method:"POST",cache:"no-store",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({recoverDay:day}),signal:controller.signal});
   const result=response.ok?parseCapturedGroupedAttendance(await response.json(),day):null;
   if(!result)throw new Error("Não foi possível consultar as chamadas capturadas. Tente novamente.");
   if(!controller.signal.aborted)setRows(result);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar as chamadas capturadas.");}
  finally{if(inflight.current===controller){inflight.current=null;setLoading(false);}}
 }
 function changeDate(value:string){
  inflight.current?.abort();inflight.current=null;setLoading(false);
  setDay(value);setRows(null);setSelected(null);setError("");
 }
 return <details className="rounded-xl border border-border bg-card p-3">
  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Recuperar chamada conjunta</summary>
  <div className="space-y-3">
   {selected?<><button type="button" className={button} onClick={()=>setSelected(null)}>Voltar à lista</button>
    <ProfessorGroupedAttendanceWorkspace key={selected.occurrenceId} reference={null} captured={{occurrenceId:selected.occurrenceId,day:selected.day}}/>
   </>:<>
    <p className="text-sm text-muted-foreground">Só é possível recuperar chamadas já capturadas.</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={list}>
     <label htmlFor={dateId} className="space-y-1 text-sm font-medium"><span className="block">Data da aula</span>
      <input id={dateId} type="date" required max={luandaDate()} className="min-h-11 rounded-lg border border-border bg-card px-3" value={day} onChange={e=>changeDate(e.target.value)}/>
     </label>
     <button type="submit" className={button} disabled={loading}>{loading?"A consultar…":"Consultar"}</button>
    </form>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {rows?.length===0&&<p role="status" className="text-sm text-muted-foreground">Não há chamadas conjuntas capturadas nesta data.</p>}
    {!!rows?.length&&<ul className="space-y-2">{rows.map(row=>{
     const time=[hour(row.startsAt),hour(row.endsAt)].filter(Boolean).join("–");
     return <li key={row.occurrenceId}><button type="button" className={button+" w-full text-left"} onClick={()=>setSelected(row)}>
      {time&&<span className="mr-2 tabular-nums">{time}</span>}{row.members.map(m=>m.turmaNome).join(" · ")}
     </button></li>;
    })}</ul>}
   </>}
  </div>
 </details>;
}

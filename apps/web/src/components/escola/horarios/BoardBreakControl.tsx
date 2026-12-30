"use client";

import {useState} from "react";
import {moveTimetableBreak,type BreakSlot} from "@/lib/horarios/move-break";

export async function readBoardTimeSlots(schoolId:string):Promise<BreakSlot[]> {
 try {
  const result=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/slots`,{cache:"no-store"});
  const data=await result.json();
  return result.ok&&data.ok&&Array.isArray(data.items)?data.items:[];
 }catch{return [];}
}

type Confirm = (options:{title:string;message:string;confirmLabel:string})=>Promise<boolean>;

export async function saveBoardBreak(schoolId:string,slots:BreakSlot[],breakId:string,afterId:string|null,confirm:Confirm):Promise<boolean>{
 const next=moveTimetableBreak(slots,breakId,afterId);
 if(!next)throw new Error("Reveja as horas deste dia antes de mover o intervalo.");
 const changed=next.flatMap((slot,i)=>slot.ordem!==slots[i].ordem||slot.inicio.slice(0,5)!==slots[i].inicio.slice(0,5)||slot.fim.slice(0,5)!==slots[i].fim.slice(0,5)
  ? [{slot,previous:slots[i]}]:[]);
 if(!changed.length)return true;
 if(!await confirm({title:"Mover intervalo?",message:"Os horários das turmas deste turno podem mudar.",confirmLabel:"Mover intervalo"}))return false;
 const normalize=(row:BreakSlot)=>({...row,is_intervalo:row.is_intervalo??false});
 const response=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/slots`,{
  method:"POST",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({slots:changed.map(v=>normalize(v.slot)),previous_slots:changed.map(v=>normalize(v.previous))}),
 });
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.ok)throw new Error(data.error==="SLOT_TEMPORAL_CONFLICT"?"Os tempos mudaram ou sobrepõem-se. Actualize o quadro.":data.error||"Não foi possível mover o intervalo.");
 if(!changed.every(({slot})=>data.items?.some((row:BreakSlot)=>row.id===(data.slot_id_map?.[slot.id]??slot.id)&&row.ordem===slot.ordem&&row.turno_id===slot.turno_id&&row.dia_semana===slot.dia_semana&&row.inicio.slice(0,5)===slot.inicio.slice(0,5)&&row.fim.slice(0,5)===slot.fim.slice(0,5))))
  throw new Error("Não foi possível confirmar a alteração. Actualize o quadro antes de repetir.");
 return true;
}

export function BoardBreakControl({id,day,range,slots,disabled,onMove}:{id:string;day:string;range:string;slots:BreakSlot[];disabled:boolean;onMove:(id:string,after:string|null)=>Promise<boolean>}){
 const [open,setOpen]=useState(false);
 const [target,setTarget]=useState("");
 const interval=slots.find(slot=>slot.id===id);
 const lessons=slots.filter(slot=>slot.turno_id===interval?.turno_id&&slot.dia_semana===interval?.dia_semana&&!slot.is_intervalo).sort((a,b)=>a.ordem-b.ordem);
 if(!interval||lessons.length===0)return <span>{range} · Intervalo</span>;
 return <div className="space-y-1">
  <button type="button" aria-label={`Mover intervalo de ${day}, ${range}`} aria-expanded={open} className="min-h-11 text-left text-sm font-semibold underline disabled:opacity-50" disabled={disabled} onClick={()=>{setTarget("");setOpen(value=>!value);}}>{range} · Intervalo</button>
  {open&&<div className="flex flex-wrap gap-1">
   <select className="min-h-11 w-full rounded-md border border-border bg-card text-sm" aria-label={`Nova posição do intervalo de ${day}`} disabled={disabled} value={target} onChange={event=>setTarget(event.target.value)}>
    <option value="">Escolher posição</option><option value="inicio">Antes da primeira aula</option>
    {lessons.map((slot,index)=><option key={slot.id} value={slot.id}>Depois da {index+1}.ª aula</option>)}
   </select>
   <button type="button" className="min-h-11 rounded-md border border-border px-2 text-sm disabled:opacity-50" disabled={!target||disabled} onClick={async()=>{if(await onMove(id,target==="inicio"?null:target))setOpen(false);}}>Mover</button>
   <button type="button" className="min-h-11 px-2 text-sm" disabled={disabled} onClick={()=>setOpen(false)}>Cancelar</button>
  </div>}
 </div>;
}

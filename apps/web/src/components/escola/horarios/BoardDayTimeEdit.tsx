"use client";

import { useState } from "react";
import { confirmBoardDaySave, planBoardTimeEdit, sameBoardDay, type BoardTimeEdit } from "@/lib/horarios/board-time-plan";
import type { BreakSlot } from "@/lib/horarios/move-break";

export function boardTimeDay(slots: readonly BreakSlot[], anchor: BreakSlot) {
  return slots.filter(s=>s.turno_id===anchor.turno_id&&s.dia_semana===anchor.dia_semana).sort((a,b)=>a.ordem-b.ordem);
}

export async function saveBoardDayTime(schoolId:string, previous:BreakSlot[], edit:BoardTimeEdit, restore?: BreakSlot[]) {
  const expected=planBoardTimeEdit(previous,edit,restore);
  if(!expected)throw new Error("As horas propostas não cabem neste dia.");
  const response=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/slots`,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({board_edit:edit,previous_slots:previous.map(s=>({...s,is_intervalo:!!s.is_intervalo})),
      ...(restore?{restore_slots:restore.map(s=>({...s,is_intervalo:!!s.is_intervalo}))}:{})}),
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result?.ok)throw new Error(result?.error==="SLOT_TEMPORAL_CONFLICT"?"Os tempos sobrepõem-se. Nenhum tempo foi alterado.":result?.error??"Não foi possível guardar os tempos.");
  const confirmed=confirmBoardDaySave(previous,expected,result.items,result.slot_id_map);
  if(!confirmed)throw new Error("Não foi possível confirmar a alteração. Actualize o quadro antes de repetir.");
  return confirmed;
}

const action="min-h-11 rounded-md px-2 text-xs font-medium disabled:opacity-50";
export function BoardDayTimeEdit({day,mode,anchor,slots,afterId,disabled,onSave,onClose}:{day:string;mode:"start"|"duration"|"break";anchor:BreakSlot;slots:BreakSlot[];afterId?:string|null;disabled:boolean;onSave:(previous:BreakSlot[],edit:BoardTimeEdit)=>Promise<boolean>;onClose:()=>void}) {
 const [value,setValue]=useState((mode==="start"?anchor.inicio:anchor.fim).slice(0,5));
 const [target,setTarget]=useState(afterId===null?"inicio":afterId??"");
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const old=boardTimeDay(slots,anchor);
 const edit:BoardTimeEdit|null=mode==="break" ? target ? {kind:"break",id:anchor.id,afterId:target==="inicio"?null:target}:null
  : mode==="start"?{kind:"start",id:anchor.id,start:value}:{kind:"duration",id:anchor.id,end:value};
 const next=edit?planBoardTimeEdit(old,edit):null;
 const change=next&&!sameBoardDay(old,next);
 const range=(s:BreakSlot)=>`${s.inicio.slice(0,5)}–${s.fim.slice(0,5)}`;
 const handleSave=async()=>{
   if(!edit||!change||saving||disabled)return;
   setSaving(true);setError("");
   try {if(await onSave(old,edit))onClose();}
   catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar os tempos.");}
   finally{setSaving(false);}
 };
 return <div role="group" aria-label={`Editar tempos de ${day}`} className="my-1 space-y-2 rounded-lg border border-border bg-card p-2 text-left text-xs text-foreground" onKeyDown={event=>{if(event.key==="Escape"){event.stopPropagation();onClose();}}}>
   {mode==="break"?<select className="min-h-11 w-full rounded-md border border-border bg-card px-1" aria-label={`Nova posição do intervalo de ${day}`} value={target} disabled={saving} onChange={event=>setTarget(event.target.value)}>
      <option value="">Escolher posição</option><option value="inicio">Antes da primeira aula</option>
      {old.filter(slot=>!slot.is_intervalo).map((slot,index)=><option key={slot.id} value={slot.id}>Depois da {index+1}.ª aula</option>)}
    </select>:<label className="block text-xs font-semibold">{mode==="start"?"Novo início do dia":`Novo fim · começa às ${anchor.inicio.slice(0,5)}`}
      <input type="time" step={60} className="mt-1 block min-h-11 w-full min-w-0 rounded-md border border-border bg-card px-1" value={value} disabled={saving} onChange={e=>setValue(e.target.value)}/>
    </label>}
   {next&&change&&<><p className="text-muted-foreground">Tempos partilhados pelo turno. Horários oficiais ficam protegidos.</p>
     <ul className="max-h-32 space-y-1 overflow-y-auto tabular-nums" aria-label="Antes e depois">
      {next.flatMap(slot=>{const before=old.find(s=>s.id===slot.id)!;return before.ordem!==slot.ordem||range(before)!==range(slot)?[<li key={slot.id}>{slot.is_intervalo?"Intervalo · ":""}{range(before)} → {range(slot)}</li>]:[];})}
     </ul></>}
   {edit&&!next&&<p role="alert" className="text-destructive">As horas não cabem neste dia.</p>}
   {error&&<p role="alert" className="text-destructive">{error}</p>}
   <div className="flex flex-wrap gap-1">
     <button type="button" className={action+" bg-primary text-primary-foreground"} disabled={!change||disabled||saving} onClick={()=>void handleSave()}>{saving?"A guardar…":mode==="break"?"Mover":"Aplicar"}</button>
     <button type="button" className={action} disabled={saving} onClick={onClose}>Cancelar</button>
   </div>
 </div>;
}

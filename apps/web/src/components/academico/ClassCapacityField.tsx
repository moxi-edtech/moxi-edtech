"use client";
import {useId} from "react";
import {parseClassCapacity,SUGGESTED_CLASS_CAPACITY} from "@/lib/academico/class-capacity";
export function ClassCapacityField({value,onChange,disabled=false}:{value:string;onChange:(value:string)=>void;disabled?:boolean}){
 const id=useId(),invalid=value!==""&&parseClassCapacity(value)===null;
 return <div className="space-y-2 text-sm">
  <label htmlFor={id} className="font-medium">Capacidade máxima por turma</label>
  <input id={id} aria-label="Capacidade máxima" aria-describedby={id+"-help"} aria-invalid={invalid} className="min-h-11 w-full rounded-xl border border-border bg-card px-3 focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold" type="number" min={1} max={80} step={1} value={value} placeholder={String(SUGGESTED_CLASS_CAPACITY)} onChange={e=>onChange(e.target.value)} disabled={disabled}/>
  <div id={id+"-help"} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
   <span>Indique a lotação real. A sugestão é {SUGGESTED_CLASS_CAPACITY} alunos.</span>
   <button type="button" disabled={disabled} onClick={()=>onChange(String(SUGGESTED_CLASS_CAPACITY))} className="min-h-11 rounded-xl border border-border px-3 font-medium text-foreground">Usar {SUGGESTED_CLASS_CAPACITY}</button>
  </div>
  {invalid&&<p role="alert" className="text-destructive text-xs">Indique um número inteiro entre 1 e 80.</p>}
 </div>;
}

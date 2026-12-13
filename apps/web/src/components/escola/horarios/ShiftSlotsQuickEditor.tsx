"use client";
import React,{useState,useRef} from "react";
import {Button} from "@/components/ui/Button";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {useConfirm} from "@/components/feedback/FeedbackSystem";
import {buildTurnoTemplate} from "@/lib/horarios/turno-template";
import {QuickEditorFrame,quickField,quickRequest,quickJSON} from "./QuickEditorFrame";
type Slot={id:string;turno_id?:string|null;dia_semana:number};
const days=["Seg","Ter","Qua","Qui","Sex","Sáb","Dom"];
export function ShiftSlotsQuickEditor({schoolId,turno,slots,onSaved,onClose,onBusyChange}:{schoolId:string;turno:string;slots:readonly Slot[];onSaved:()=>void;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const occupied=new Set(slots.filter(s=>s.turno_id===turno).map(s=>s.dia_semana));
 const [selected,setSelected]=useState<number[]>([1,2,3,4,5].filter(d=>!occupied.has(d)));
 const [start,setStart]=useState(turno==="tarde"?"13:30":turno==="noite"?"18:30":"07:30");
 const [count,setCount]=useState("5"),[minutes,setMinutes]=useState("45"),[pause,setPause]=useState("0"),[after,setAfter]=useState("2");
 const [busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);const {online}=useOfflineStatus();const confirm=useConfirm();
 async function save(){
  if(lock.current||!online)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError("");
  try{
   const items=buildTurnoTemplate({turno,inicio:start,aulas:Number(count),minutos:Number(minutes),pausaApos:Number(pause)>0?Number(after):0,pausaMinutos:Number(pause),intervaloEntre:0,dias:selected.filter(d=>!occupied.has(d))}).items;
   if(!await confirm({title:"Configurar tempos do turno?",message:"Estes tempos ficam disponíveis para todas as turmas deste turno, apenas nos dias ainda vazios.",confirmLabel:"Guardar tempos"}))return;
   const result=await quickRequest(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/slots`,quickJSON({append_empty_days:true,slots:items}));
   if(!Array.isArray(result.items)||result.items.length!==items.length)throw new Error("Gravação não confirmada. Actualize a configuração.");
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Falha ao guardar tempos.");}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <QuickEditorFrame title="Tempos do turno" busy={busy} error={error} onClose={onClose}>
 <p className="text-muted-foreground">Apenas dias sem configuração. Os tempos existentes não são substituídos.</p>
 <div className="flex flex-wrap gap-2">{days.map((day,i)=><Button key={day} size="sm" variant="outline" disabled={busy||occupied.has(i+1)} aria-pressed={selected.includes(i+1)} onClick={()=>setSelected(old=>old.includes(i+1)?old.filter(d=>d!==i+1):[...old,i+1])}>{day}{selected.includes(i+1)?" ✓":""}</Button>)}</div>
 <div className="grid grid-cols-2 gap-2"><label>Início<input className={quickField} type="time" value={start} disabled={busy} onChange={e=>setStart(e.target.value)}/></label><label>Aulas por dia<input className={quickField} type="number" min={1} max={16} value={count} disabled={busy} onChange={e=>setCount(e.target.value)}/></label><label>Minutos por aula<input className={quickField} type="number" min={15} max={120} value={minutes} disabled={busy} onChange={e=>setMinutes(e.target.value)}/></label><label>Intervalo (minutos)<input className={quickField} type="number" min={0} max={120} value={pause} disabled={busy} onChange={e=>setPause(e.target.value)}/></label>{Number(pause)>0&&<label>Intervalo após aula<input className={quickField} type="number" min={1} value={after} disabled={busy} onChange={e=>setAfter(e.target.value)}/></label>}</div>
 <div className="flex justify-end"><Button tone="gold" loading={busy} disabled={!online||busy||!selected.length} onClick={()=>void save()}>Guardar tempos</Button></div>
 </QuickEditorFrame>;
}

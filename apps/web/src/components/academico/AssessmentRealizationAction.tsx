"use client";
import {useRef,useState} from "react";
import {Check,RefreshCw} from "lucide-react";
import {realizationState,realizationReasons,type RealizationReason,type AssessmentRealizationRecord} from "@/lib/academico/assessment-realization";
const secondary="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50";
export default function AssessmentRealizationAction({row,endpoint,onSaved,disabled=false}:{row:AssessmentRealizationRecord;endpoint:string;onSaved:()=>void|Promise<unknown>;disabled?:boolean}){
 const [editing,setEditing]=useState(false),[reason,setReason]=useState<RealizationReason| "">("");
 const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const state=realizationState(row);
 const confirming=state==="por_confirmar";
 if(!confirming&&state!=="realizada")return null;
 async function save(){
  if(lock.current||!row.updated_at||(!confirming&&!reason))return;
  lock.current=true;setBusy(true);setError("");
  try{
   const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:confirming?"confirm-realization":"revoke-realization",id:row.id,expected:row.updated_at,...(confirming?{}:{reason})})});
   const json=await response.json().catch(()=>null);
   if(!response.ok||!json?.ok)throw new Error(json?.error??"Não foi possível guardar.");
   setEditing(false);setReason("");await onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
  finally{lock.current=false;setBusy(false);}
 }
 return <div className="space-y-2">
  {!editing?<button type="button" disabled={disabled||busy} className={secondary} onClick={()=>{setError("");setEditing(true);}}>{confirming?<Check size={16}/>:<RefreshCw size={16}/>} {confirming?"Confirmar realização":"Rever confirmação"}</button>:<div className="space-y-2 rounded-xl border border-border p-3 text-sm">
    {confirming?<p>Confirma que esta avaliação foi efectivamente realizada? As notas mantêm-se.</p>:<label className="block">Motivo da revisão<select className="mt-1 w-full rounded-xl border border-border bg-card p-2" disabled={busy} value={reason} onChange={e=>setReason(e.target.value as RealizationReason|"")}><option value="">Seleccione o motivo</option>{Object.entries(realizationReasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
    <div className="flex flex-wrap gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setEditing(false)}>Voltar</button><button type="button" disabled={disabled||busy||(!confirming&&!reason)} className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50" onClick={()=>void save()}>{busy?"A guardar…":confirming?"Confirmar":"Retirar confirmação"}</button></div>
  </div>}
  {error&&<p className="text-sm text-destructive" role="alert">{error}</p>}
 </div>;
}

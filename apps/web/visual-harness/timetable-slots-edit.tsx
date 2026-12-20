import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {FeedbackProvider} from "@/components/feedback/FeedbackSystem";
import {SlotsConfig,type HorarioSlot} from "@/components/escola/horarios/SlotsConfig";

const endpoint="/api/escolas/school-fixture/horarios/slots";
type Slot=HorarioSlot&{escola_id?:string};
const norm=(v:string)=>v.slice(0,5);
function Fixture(){
 const [persisted,setPersisted]=useState<Slot[]>([]);
 const [slots,setSlots]=useState<Slot[]>([]);
 const [ready,setReady]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 async function load(){
  const res=await fetch(endpoint,{cache:"no-store"});const json=await res.json();
  if(!res.ok||json?.ok!==true)throw new Error(json?.error||"Não foi possível carregar os tempos.");
  const items=(json.items as Slot[]).map(s=>({...s,is_intervalo:s.is_intervalo??false}));
  setPersisted(items);setSlots(items);
 }
 useEffect(()=>{void load().then(()=>setReady(true)).catch(e=>setError(e instanceof Error?e.message:String(e)));},[]);
 async function save(){
  const original=new Map(persisted.map(s=>[s.id,s]));
  const changed=slots.filter(slot=>{
   const prev=original.get(slot.id); return !prev || prev.ordem!==slot.ordem || norm(prev.inicio)!==norm(slot.inicio) || norm(prev.fim)!==norm(slot.fim) || Boolean(prev.is_intervalo)!==Boolean(slot.is_intervalo);
  }).map(s=>({...s,is_intervalo:s.is_intervalo??false}));
  if(!changed.length){setNotice("Sem alterações.");return;}
  const reordered=changed.some(slot=>original.has(slot.id)&&original.get(slot.id)?.ordem!==slot.ordem);
  const previous=changed.flatMap(slot=>{const prev=original.get(slot.id);return prev?[prev]:[]});
  const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:changed,...(reordered?{previous_slots:previous}:{})})});
  const json=await res.json().catch(()=>null);
  if(!res.ok||json?.ok!==true){setError(json?.error||"Não foi possível guardar os tempos.");return;}
  await load();setError("");setNotice("Tempos guardados.");
 }
 return <FeedbackProvider>
  <p data-testid="ready">{ready?"ready":"loading"}</p>
  <p data-testid="error" role="alert">{error}</p>
  <p data-testid="notice">{notice}</p>
  <pre data-testid="slots-json">{JSON.stringify(slots.slice().sort((a,b)=>a.turno_id.localeCompare(b.turno_id)||a.dia_semana-b.dia_semana||a.ordem-b.ordem).map(s=>({id:s.id,t:s.turno_id,d:s.dia_semana,o:s.ordem,i:s.inicio.slice(0,5),f:s.fim.slice(0,5),b:Boolean(s.is_intervalo)})))}</pre>
  {ready&&<SlotsConfig value={slots} onChange={(next)=>setSlots(next as Slot[])} onSave={save} initialTurno="matinal" initialDay={3} persistedIds={new Set(slots.map(s=>s.id))}/>}
 </FeedbackProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);

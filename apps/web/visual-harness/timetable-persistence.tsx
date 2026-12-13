import {useEffect,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {useTimetableDraftPersistence} from "@/hooks/useTimetableDraftPersistence";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {readTimetableEditor,saveTimetableRevision,type TimetableEditorSnapshot} from "@/lib/horarios/timetable-editor-contract";
import {recoverTimetableEdits} from "@/lib/horarios/recover-timetable-edits";
import type {PedagogicalLesson} from "@/lib/horarios/pedagogical-scheduler-adapter";

const scope={schoolId:"school-fixture",yearId:"year-fixture",turmaId:"class-fixture"};
function Fixture(){
 const [snapshot,setSnapshot]=useState<TimetableEditorSnapshot|null>(null);
 const [items,setItems]=useState<PedagogicalLesson[]>([]);
 const [dirty,setDirty]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const lock=useRef(false);
 const {online}=useOfflineStatus();
 useEffect(()=>{
  const controller=new AbortController();
  void readTimetableEditor(scope,controller.signal).then(data=>{setSnapshot(data);setItems(data.items);}).catch(e=>{if(!controller.signal.aborted)setError(String(e));});
  return ()=>controller.abort();
 },[]);
 async function saveDraft(){
  if(lock.current||!snapshot?.actor_id)return false;
  lock.current=true;setBusy(true);setError("");
  try{
   const data=await saveTimetableRevision(scope,snapshot.revision,items,"draft",snapshot.actor_id);
   setSnapshot({...snapshot,...data});setItems(data.items);setDirty(false);return true;
  }catch(e){setError(e instanceof Error?e.message:String(e));return false;}
  finally{lock.current=false;setBusy(false);}
 }
 const persistence=useTimetableDraftPersistence({scope,snapshot,dirty,items,blocked:busy,online,saveDraft});
 function recover(){
  if(!snapshot||!persistence.recovery)return;
  const r=persistence.recovery;
  const recovered=recoverTimetableEdits(r.base,r.items,snapshot);
  if(recovered.conflicts.length&&!window.confirm("Rever alterações concorrentes?"))return;
  if(recovered.removed.length&&!window.confirm("Actualizar configuração?"))return;
  setItems(recovered.items);setDirty(recovered.dirty);persistence.acceptRecovery(!recovered.dirty);
 }
 function edit(slot:string,value:string){
  if(!persistence.ready||busy)return;
  setItems(old=>[...old.filter(i=>i.slot_id!==slot),{slot_id:slot,disciplina_id:value,professor_id:null,sala_id:null}]);setDirty(true);
 }
 return <><p data-testid="actor">{snapshot?.actor_id??""}</p><p data-testid="online">{online?"online":"offline"}</p><p data-testid="ready">{persistence.ready?"ready":"blocked"}</p><p data-testid="durable">{persistence.durable?"durable":"not durable"}</p><p data-testid="status">{persistence.status}</p><p data-testid="error">{error||persistence.error}</p>
 {["a","b","c"].map(slot=><label key={slot}>Tempo {slot}<input aria-label={"Tempo "+slot} disabled={!persistence.ready||busy} value={items.find(i=>i.slot_id===slot)?.disciplina_id??""} onChange={e=>edit(slot,e.target.value)}/></label>)}
 {persistence.recovery&&<button onClick={recover}>Recuperar rascunho</button>}
 <button disabled={!dirty||busy||!persistence.ready||!online} onClick={()=>void saveDraft()}>Guardar agora</button></>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);

import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {readTimetableEditor,saveTimetableRevision,TimetableEditorError,type TimetableEditorSnapshot} from "@/lib/horarios/timetable-editor-contract";

const scope={schoolId:"school-fixture",yearId:"year-fixture",turmaId:"class-fixture"};
function Fixture(){
 const [snapshot,setSnapshot]=useState<TimetableEditorSnapshot|null>(null);
 const [items,setItems]=useState<Array<{slot_id:string;disciplina_id:string;professor_id:null;sala_id:null}>>([]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [ready,setReady]=useState(false);
 useEffect(()=>{const controller=new AbortController();void readTimetableEditor(scope,controller.signal).then(data=>{setSnapshot(data);setItems(data.items as typeof items);setReady(true);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:String(e));});return()=>controller.abort();},[]);
 async function save(mode:"draft"|"publish"){
  if(!snapshot||busy)return;setBusy(true);setError("");setNotice("");
  try{
   const data=await saveTimetableRevision(scope,snapshot.revision,items.map((i)=>({...i,professor_id:i.professor_id??null,sala_id:i.sala_id??null})),mode,snapshot.actor_id);
   setSnapshot({...snapshot,...data});setItems((data.items??items) as typeof items);
   setNotice(mode==="publish"?"Nova versão publicada.":"Rascunho guardado; o horário publicado mantém-se.");
  }catch(e){
   setError(e instanceof TimetableEditorError||e instanceof Error?e.message:"Falha ao guardar.");
  }finally{setBusy(false);}
 }
 const value=items.find(i=>i.slot_id==="a")?.disciplina_id??"";
 return <section>
  <p data-testid="ready">{ready?"ready":"loading"}</p>
  <p data-testid="official">{snapshot?.official_id??"none"}</p>
  <p data-testid="draft">{snapshot?.draft_id??"none"}</p>
  <p data-testid="revision">{snapshot?.revision??""}</p>
  <p data-testid="notice">{notice}</p>
  <p data-testid="error" role="alert">{error}</p>
  <label>Tempo a<input aria-label="Tempo a" disabled={!ready||busy} value={value} onChange={e=>setItems(old=>[...old.filter(i=>i.slot_id!=="a"),{slot_id:"a",disciplina_id:e.target.value,professor_id:null,sala_id:null}])}/></label>
  <button disabled={!ready||busy} onClick={()=>void save("draft")}>Guardar rascunho</button>
  <button disabled={!ready||busy} onClick={()=>void save("publish")}>Publicar nova versão</button>
 </section>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);

import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {SchedulerBoard,TimetableBreakDragHandle} from "@/components/escola/horarios/SchedulerBoard";
import {ExceptionalTimeQuickEditor} from "@/components/escola/horarios/ExceptionalTimeQuickEditor";
import {TeacherAssignmentQuickPicker} from "@/components/professores/TeacherAssignmentQuickPicker";
import {pedagogicalSchedulerAdapter,applyPedagogicalGrid,type PedagogicalLesson} from "@/lib/horarios/pedagogical-scheduler-adapter";
import {BoardBreakControl,readBoardTimeSlots,saveBoardBreak} from "@/components/escola/horarios/BoardBreakControl";
import {BoardDayTimeEdit,saveBoardDayTime} from "@/components/escola/horarios/BoardDayTimeEdit";
import type {BoardTimeEdit} from "@/lib/horarios/board-time-plan";
import {type BreakSlot} from "@/lib/horarios/move-break";
import {slotPermitidoParaDisciplina} from "@/lib/horarios/janela-disciplina";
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
function JanelaEmQuadro({hasOpposite}:{hasOpposite:boolean}){
 const slots=[{id:"own",dia_semana:1,inicio:"08:00",fim:"08:45",turno_id:"matinal"},...(hasOpposite?[{id:"opposite",dia_semana:1,inicio:"14:00",fim:"14:45",turno_id:"tarde"}]:[])];
 const board=pedagogicalSchedulerAdapter(slots,[],"matinal");
 const [grid,setGrid]=useState(board.grid);
 const [screen,setScreen]=useState("");
 return <section><p data-testid="setup-screen">{screen}</p><p data-testid="placed">{Object.entries(grid).filter(([,id])=>id).map(([key])=>board.slotLookup[key]).join(",")}</p><SchedulerBoard
  {...board} grid={grid} onGridChange={setGrid}
  aulas={[{id:"ef",cursoMatrizId:"ef-offering",disciplina:"Educação Física",sigla:"EF",professor:"Docente",cor:"",temposTotal:1,temposAlocados:0,janelaHorario:"turno_oposto"}]}
  slotAllowsAula={(key)=>{const slot=slots.find(s=>s.id===board.slotLookup[key]);return !!slot&&slotPermitidoParaDisciplina(slot,"matinal","turno_oposto");}}
  prepareSubjectTime={(_aula,dia)=>({label:"Preparar tempos da tarde",onClick:()=>setScreen("Tarde · "+dia)})}
  configureSubjectWindow={()=>()=>setScreen("Oferta EF")}
 /></section>;
}
function JointInCell(){
 const [picker,setPicker]=useState<string|null>(null);
 const [assigned,setAssigned]=useState(false);
 const board=pedagogicalSchedulerAdapter([{id:"joint-slot",dia_semana:1,inicio:"10:00",fim:"10:45",turno_id:"matinal"}],[{slot_id:"joint-slot",disciplina_id:"entrepreneurship",professor_id:null,sala_id:null}],"matinal");
 return <SchedulerBoard {...board} aulas={[{id:"entrepreneurship",cursoMatrizId:"offering",disciplina:"Empreendedorismo",sigla:"EMP",professor:assigned?"Professor A":"Docente por atribuir",professorId:assigned?"teacher":null,cor:"",temposTotal:1,temposAlocados:0}]}
 onRequestProfessor={(_aula,key)=>setPicker(key)} teacherPicker={picker?{slotKey:picker,content:<TeacherAssignmentQuickPicker schoolId={scope.schoolId} yearId={scope.yearId} turmaId={scope.turmaId} matrixId="offering" canAssign={!assigned} canReplace={false} onClose={()=>setPicker(null)} onSaved={()=>{setAssigned(true);setPicker(null);}}/>}:null}/>;
}
function WeekInBoard({exceptional=false}:{exceptional?:boolean}){
 const [snapshot,setSnapshot]=useState<TimetableEditorSnapshot|null>(null);
 const [items,setItems]=useState<PedagogicalLesson[]>([]);
 const [previous,setPrevious]=useState<PedagogicalLesson[][]>([]);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 useEffect(()=>{void readTimetableEditor(scope).then(data=>{setSnapshot(data);setItems(data.items);});},[]);
 if(!snapshot)return <p>Loading</p>;
 const board=pedagogicalSchedulerAdapter(snapshot.slots,items,"matinal");
 return <section>
 {exceptional&&<ExceptionalTimeQuickEditor {...scope} defaultTurn="tarde" subjects={snapshot.subjects} peers={[{id:"peer-fixture",nome:"Turma A da 12.ª"}]}
  disabled={busy} onBusyChange={setBusy} onCreated={()=>{void readTimetableEditor(scope).then(setSnapshot);}}/>}
 <SchedulerBoard {...board} externalActions busy={busy} aulas={snapshot.subjects.map(s=>({id:s.id,disciplina:s.nome,sigla:s.nome.slice(0,3),professor:s.professor??"",professorId:s.professor_id,cor:"",temposTotal:s.carga??0,temposAlocados:0,janelaHorario:s.janela_horario}))}
 slotAllowsAula={(key,id)=>{const slot=snapshot.slots.find(s=>s.id===board.slotLookup[key]);return !!slot&&(slot.disciplina_excepcional_id?slot.disciplina_excepcional_id===id:slotPermitidoParaDisciplina({...slot,turno_id:slot.turno_id??"matinal"},"matinal",snapshot.subjects.find(s=>s.id===id)?.janela_horario));}}
 onGridChange={grid=>{setPrevious(old=>[...old,items]);setItems(applyPedagogicalGrid(grid,board.slotLookup,snapshot.subjects,items));}}
 canUndo={previous.length>0} onUndo={()=>{if(previous.length){setItems(previous.at(-1)!);setPrevious(old=>old.slice(0,-1));}}}/>
 <button disabled={busy||!items.length} onClick={async()=>{setBusy(true);try{const data=await saveTimetableRevision(scope,snapshot.revision,items,"publish",snapshot.actor_id);setSnapshot({...snapshot,...data});setItems(data.items);setNotice("Semana publicada");}catch(e){setNotice(String(e));}finally{setBusy(false);}}}>Publicar semana</button>
 <p data-testid="week-notice">{notice}</p><pre data-testid="week-items">{JSON.stringify(items)}</pre>
 </section>;
}
function BreakInBoard(){
 const [slots,setSlots]=useState<BreakSlot[]>([]);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 useEffect(()=>{void readBoardTimeSlots(scope.schoolId).then(setSlots);},[]);
 const board=pedagogicalSchedulerAdapter(slots,[],"matinal");
 return <><SchedulerBoard {...board} busy={busy} renderBreak={(key,day,range)=><BoardBreakControl
 id={board.breakLookup[key]} day={day} range={range} slots={slots} disabled={busy}
 onMove={async(id,after)=>{setBusy(true);try{
   const success=await saveBoardBreak(scope.schoolId,slots,id,after,async()=>window.confirm("Mover intervalo?"));
   if(success){setSlots(await readBoardTimeSlots(scope.schoolId));setNotice("Movido");}
   return success;
 }catch(err){setNotice(String(err));return false;}finally{setBusy(false);}}}/>}/><p role="status">{notice}</p></>;
}
function DirectTimesInBoard(){
 const [slots,setSlots]=useState<BreakSlot[]>([]);
 const [target,setTarget]=useState<{key:string;mode:"start"|"duration"|"break";afterId?:string}|null>(null);
 useEffect(()=>{void readBoardTimeSlots(scope.schoolId).then(setSlots);},[]);
 const board=pedagogicalSchedulerAdapter(slots,[],"matinal");
 const save=async(previous:BreakSlot[],edit:BoardTimeEdit)=>{
   setSlots((await saveBoardDayTime(scope.schoolId,previous,edit)).after);return true;
 };
 const render=(key:string,day:string,id:string)=>{
   const anchor=slots.find(s=>s.id===id);
   return anchor&&target?.key===key?<BoardDayTimeEdit key={key+target.afterId} day={day} mode={target.mode} anchor={anchor} afterId={target.afterId}
     slots={slots} disabled={false} onSave={save} onClose={()=>setTarget(null)}/>:null;
 };
 return <SchedulerBoard {...board} externalActions onEditTime={key=>setTarget({key,mode:"duration"})}
   renderTimeEdit={key=>render(key,"Segunda",board.slotLookup[key])}
   renderDayStart={day=><><button type="button" onClick={()=>setTarget({key:day,mode:"start"})}>Início de {day}</button>{render(day,day,slots[0]?.id)}</>}
   onBreakDrop={(key,destination)=>setTarget({key,mode:"break",afterId:board.slotLookup[destination]})}
   renderBreak={(key,day,range)=><div><TimetableBreakDragHandle slotKey={key} disabled={false}/>
     <button type="button" onClick={()=>setTarget({key,mode:"break"})}>{range} · Intervalo</button>{render(key,day,board.breakLookup[key])}</div>}/>;
}
const args=new URLSearchParams(window.location.search);
createRoot(document.getElementById("root")!).render(args.has("direct")?<DirectTimesInBoard/>:args.has("break")?<BreakInBoard/>:args.has("week")?<WeekInBoard exceptional={args.has("especial")}/>:args.has("joint")?<JointInCell/>:args.has("janela")?<JanelaEmQuadro hasOpposite={args.get("janela")!=="sem-tempos"}/>:<Fixture/>);


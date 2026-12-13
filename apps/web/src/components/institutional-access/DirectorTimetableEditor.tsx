"use client";

import {useEffect,useRef,useState,type MutableRefObject} from "react";
import {CalendarDays,RefreshCw} from "lucide-react";
import {SchedulerBoard,TimetableEditorActions} from "@/components/escola/horarios/SchedulerBoard";
import {generateTimetableDraft,regenerateConfirmation} from "@/lib/horarios/generate-timetable-draft";
import {useConfirm} from "@/components/feedback/FeedbackSystem";
import {pedagogicalSchedulerAdapter,applyPedagogicalGrid,type PedagogicalSlot as Slot,type PedagogicalSubject as Subject,type PedagogicalLesson as Lesson} from "@/lib/horarios/pedagogical-scheduler-adapter";

type Snapshot={revision:string;official_id:string|null;draft_id:string|null;slots:Slot[];subjects:Subject[];rooms:{id:string;nome:string}[];items:Lesson[]};
const days:Record<number,string>={1:"Segunda-feira",2:"Terça-feira",3:"Quarta-feira",4:"Quinta-feira",5:"Sexta-feira",6:"Sábado",7:"Domingo"};
const field="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";

export default function DirectorTimetableEditor({schoolId,yearId,turmaId,onSaved,closeGuardRef}:{schoolId:string;yearId:string;turmaId:string;onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
 const [open,setOpen]=useState(false);
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [items,setItems]=useState<Lesson[]>([]);
 const [busy,setBusy]=useState(false);
 const [generating,setGenerating]=useState(false);
 const [publishing,setPublishing]=useState(false);
 const confirm=useConfirm();
 const [message,setMessage]=useState("");
 const [failed,setFailed]=useState(false);
 const [stale,setStale]=useState(false);
 const [dirty,setDirty]=useState(false);
 const lock=useRef(false);
 const url=`/api/escolas/${schoolId}/horarios/quadro`;
 const params=new URLSearchParams({editor:"1",turma_id:turmaId,ano_letivo_id:yearId});
 async function load(){
   if(lock.current)return;
   lock.current=true;setBusy(true);setMessage("");setFailed(false);
   try{
     const response=await fetch(url+"?"+params,{cache:"no-store"});
     const body=await response.json();
     const data=body.data as Snapshot;
     if(!response.ok||body.ok!==true||!data||typeof data.revision!=="string"||!Array.isArray(data.items)||!Array.isArray(data.slots)||!Array.isArray(data.subjects)||!Array.isArray(data.rooms))throw new Error(body.error||"Quadro indisponível.");
     setSnapshot(data);setItems(data.items);setDirty(false);setStale(false);
   }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Quadro indisponível.");}
   finally{lock.current=false;setBusy(false);}
 }
 useEffect(()=>{
   if(!dirty)return;
   const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
   window.addEventListener("beforeunload",guard);return()=>window.removeEventListener("beforeunload",guard);
 },[dirty]);
 useEffect(()=>{
   if(!closeGuardRef)return;
   closeGuardRef.current=()=>busy||(dirty&&!window.confirm("Descartar as alterações locais?"));
   return()=>{closeGuardRef.current=null;};
 },[busy,dirty,closeGuardRef]);
 const lessons=new Map(items.map(i=>[i.slot_id,i]));
 const subjects=new Map(snapshot?.subjects.map(s=>[s.id,s])??[]);
 const unavailable=!!snapshot&&items.some(i=>!snapshot.slots.some(s=>s.id===i.slot_id)||!subjects.has(i.disciplina_id));
 const board=snapshot?pedagogicalSchedulerAdapter(snapshot.slots,items):null;
 async function generate(){
   if(lock.current||!snapshot||!board||stale||unavailable||!snapshot.slots.length||!snapshot.subjects.length)return;
   lock.current=true;setBusy(true);setGenerating(true);
   try{
     if(items.length&&!(await confirm(regenerateConfirmation)))return;
     const proposal=await generateTimetableDraft({schoolId,turmaId,slotLookup:board.slotLookup,subjectIds:snapshot.subjects.map(s=>s.id)});
     setFailed(false);
     if(!proposal.items.length){setMessage("Não foi encontrada uma distribuição. O quadro anterior foi mantido.");return;}
     const roomIds=new Set(snapshot.rooms.map(room=>room.id));
     if(proposal.items.some(item=>item.sala_id&&!roomIds.has(item.sala_id)))throw new Error("A proposta contém uma sala não disponível. O quadro anterior foi mantido.");
     setItems(proposal.items);setDirty(true);
     setMessage(proposal.unmet.length?"Horário gerado com pendências: "+proposal.detail:proposal.items.length+" tempo(s) gerado(s). Reveja e publique quando estiver pronto.");
   }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Não foi possível gerar o horário.");}
   finally{lock.current=false;setBusy(false);setGenerating(false);}
 }
 async function save(publish:boolean){
   if(lock.current||!snapshot||stale||unavailable||publish&&!items.length)return;
   lock.current=true;setBusy(true);setPublishing(publish);
   try{
     if(publish&&!(await confirm({title:"Publicar horário?",message:"O novo horário ficará disponível nos portais.",confirmLabel:"Publicar horário"})))return;
     setMessage("");setFailed(false);
     const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({turma_id:turmaId,ano_letivo_id:yearId,expected_revision:snapshot.revision,items,mode:publish?"publish":"draft"})});
     const body=await response.json();
     if(!response.ok||body.ok!==true||!body.data||typeof body.data.revision!=="string"||!Array.isArray(body.data.items)){
       if(body.code==="STALE_REVISION")setStale(true);
       throw new Error(body.error||"Não foi possível guardar.");
     }
     setSnapshot(old=>old?{...old,revision:body.data.revision,official_id:body.data.official_id,draft_id:body.data.draft_id,items:body.data.items}:null);
     setItems(body.data.items);setDirty(false);setMessage(publish?"Horário oficial publicado.":"Rascunho guardado.");onSaved();
   }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Não foi possível guardar.");}
   finally{lock.current=false;setBusy(false);setPublishing(false);}
 }
 return <section className="space-y-3 rounded-xl border border-border p-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <h3 className="font-semibold text-klasse-green">Editor de horários</h3>
     <button type="button" className={secondary} disabled={busy} onClick={()=>{if(open){if(dirty&&!window.confirm("Descartar as alterações locais?"))return;setOpen(false);setDirty(false);}else{setSnapshot(null);setItems([]);setOpen(true);void load();}}}><CalendarDays size={16}/>{open?"Fechar editor":"Editar horário"}</button>
   </div>
   {open&&<>
     <p className="text-sm text-muted-foreground">Organize os tempos e salas. Os docentes vêm das atribuições confirmadas. O horário oficial mantém-se até publicar a nova versão.</p>
     {snapshot&&<p className="text-sm font-medium">{snapshot.draft_id?"Rascunho em edição":snapshot.official_id?"Horário oficial — nova revisão":"Primeira publicação"}</p>}
     {message&&<p role={failed?"alert":"status"} className={failed?"text-sm text-destructive":"text-sm text-klasse-green"}>{message}</p>}
     {busy&&!snapshot&&<p role="status" className="text-sm">A carregar horário…</p>}
     {unavailable&&<p role="alert" className="text-sm text-destructive">O horário contém tempos ou disciplinas que já não pertencem à configuração actual. É necessária reconciliação antes de editar.</p>}
     {snapshot&&<>
       {!snapshot.slots.length&&<p role="alert" className="text-sm text-muted-foreground">Não existem tempos lectivos configurados para o turno.</p>}
       {!snapshot.subjects.length&&<p role="alert" className="text-sm text-muted-foreground">Não existem disciplinas publicadas para o horário.</p>}
       {board&&snapshot.slots.length>0&&<SchedulerBoard externalActions diasSemana={board.diasSemana} tempos={board.tempos} slotLookup={board.slotLookup} grid={board.grid}
         aulas={snapshot.subjects.map(s=>({id:s.id,disciplina:s.nome,sigla:s.nome.slice(0,3).toUpperCase(),professor:s.professor??"Docente por atribuir",professorId:s.professor_id,cor:"bg-klasse-green/10",temposTotal:s.carga??0,temposAlocados:0,missingLoad:s.carga==null}))}
         existingAssignments={items} salas={snapshot.rooms} busy={busy||stale||unavailable}
         onGridChange={grid=>{if(busy||stale||unavailable)return;setItems(old=>applyPedagogicalGrid(grid,board.slotLookup,snapshot.subjects,old));setDirty(true);}}/>}
       {items.length>0&&<details className="rounded-xl border border-border p-3 text-sm">
         <summary className="cursor-pointer font-medium">Salas por tempo lectivo</summary>
         <div className="mt-3 space-y-2">{snapshot.slots.filter(slot=>lessons.has(slot.id)).map(slot=>{
           const lesson=lessons.get(slot.id)!;
           return <label key={slot.id} className="grid gap-2 sm:grid-cols-2 sm:items-center"><span>{days[slot.dia_semana]} · {slot.inicio.slice(0,5)}–{slot.fim.slice(0,5)} · {subjects.get(lesson.disciplina_id)?.nome??"—"}</span>
             <select aria-label={days[slot.dia_semana]+" "+slot.inicio+" sala"} className={field} disabled={busy||stale||unavailable} value={lesson.sala_id??""} onChange={e=>{setItems(old=>old.map(i=>i.slot_id===slot.id?{...i,sala_id:e.target.value||null}:i));setDirty(true);}}><option value="">Sem sala</option>{snapshot.rooms.map(room=><option key={room.id} value={room.id}>{room.nome}</option>)}</select></label>;
         })}</div>
       </details>}
       <details className="text-sm"><summary className="cursor-pointer font-medium">Distribuição da carga lectiva</summary><div className="mt-2 space-y-1">{snapshot.subjects.map(s=><p key={s.id}>{s.nome}: {items.filter(i=>i.disciplina_id===s.id).length} / {s.carga??"—"} tempos</p>)}</div></details>
       <TimetableEditorActions onGenerate={()=>void generate()} onSave={()=>void save(false)} onPublish={()=>void save(true)} busy={busy||stale||unavailable} generating={generating} publishing={publishing} canSave={dirty} canPublish={items.length>0} publishLabel={snapshot.official_id?"Republicar horário":"Publicar horário"}/>
     </>}
     <button type="button" disabled={busy} className={secondary} onClick={()=>{if(!dirty||window.confirm("Descartar alterações locais e recarregar?"))void load();}}><RefreshCw size={16}/>Actualizar quadro</button>
   </>}
 </section>;
}

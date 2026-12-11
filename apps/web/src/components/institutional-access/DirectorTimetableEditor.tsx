"use client";

import {useEffect,useRef,useState} from "react";
import {CalendarDays,Check,Save,RefreshCw} from "lucide-react";

type Slot={id:string;dia_semana:number;inicio:string;fim:string};
type Subject={id:string;nome:string;professor_id:string|null;professor:string|null;carga:number|null};
type Lesson={slot_id:string;disciplina_id:string;professor_id:string|null;sala_id:string|null};
type Snapshot={revision:string;official_id:string|null;draft_id:string|null;slots:Slot[];subjects:Subject[];rooms:{id:string;nome:string}[];items:Lesson[]};
const days:Record<number,string>={1:"Segunda-feira",2:"Terça-feira",3:"Quarta-feira",4:"Quinta-feira",5:"Sexta-feira",6:"Sábado",7:"Domingo"};
const field="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-medium text-white hover:brightness-95 disabled:opacity-50";
const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";

export default function DirectorTimetableEditor({schoolId,yearId,turmaId,onSaved}:{schoolId:string;yearId:string;turmaId:string;onSaved:()=>void}){
 const [open,setOpen]=useState(false);
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [items,setItems]=useState<Lesson[]>([]);
 const [busy,setBusy]=useState(false);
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
 const lessons=new Map(items.map(i=>[i.slot_id,i]));
 const subjects=new Map(snapshot?.subjects.map(s=>[s.id,s])??[]);
 const unavailable=!!snapshot&&items.some(i=>!snapshot.slots.some(s=>s.id===i.slot_id)||!subjects.has(i.disciplina_id));
 const chooseSubject=(slot:string,id:string)=>{
   setItems(old=>{
     const previous=old.find(i=>i.slot_id===slot),subject=subjects.get(id);
     return [...old.filter(i=>i.slot_id!==slot),...(subject?[{slot_id:slot,disciplina_id:id,professor_id:subject.professor_id,sala_id:previous?.sala_id??null}]:[])];
   });setDirty(true);
 };
 async function save(publish:boolean){
   if(lock.current||!snapshot||stale||unavailable||publish&&!items.length)return;
   if(publish&&!window.confirm(snapshot.official_id?"Publicar a nova versão e arquivar o horário oficial anterior?":"Publicar o horário desta turma?"))return;
   lock.current=true;setBusy(true);setMessage("");setFailed(false);
   try{
     const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({turma_id:turmaId,ano_letivo_id:yearId,expected_revision:snapshot.revision,items,mode:publish?"publish":"draft"})});
     const body=await response.json();
     if(!response.ok||body.ok!==true||!body.data||typeof body.data.revision!=="string"||!Array.isArray(body.data.items)){
       if(body.code==="STALE_REVISION")setStale(true);
       throw new Error(body.error||"Não foi possível guardar.");
     }
     setSnapshot(old=>old?{...old,revision:body.data.revision,official_id:body.data.official_id,draft_id:body.data.draft_id,items:body.data.items}:null);
     setItems(body.data.items);setDirty(false);setMessage(publish?"Horário oficial publicado.":"Rascunho guardado.");onSaved();
   }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Não foi possível guardar.");}
   finally{lock.current=false;setBusy(false);}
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
       {Object.entries(days).map(([day,label])=>{
         const slots=snapshot.slots.filter(s=>s.dia_semana===Number(day));
         return slots.length?<section key={day} className="space-y-2 rounded-xl border border-border p-3"><h4 className="font-semibold text-sm">{label}</h4>
          {slots.map(slot=>{
            const lesson=lessons.get(slot.id),subject=subjects.get(lesson?.disciplina_id??"");
            return <div key={slot.id} className="grid gap-2 border-t border-border pt-2 sm:grid-cols-[110px_1fr_1fr] sm:items-center">
             <span className="text-sm tabular-nums">{slot.inicio.slice(0,5)}–{slot.fim.slice(0,5)}</span>
             <div><select aria-label={label+" "+slot.inicio+" disciplina"} className={field} disabled={busy||stale||unavailable} value={lesson?.disciplina_id??""} onChange={e=>chooseSubject(slot.id,e.target.value)}><option value="">Sem aula</option>{snapshot.subjects.map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select>{subject&&<p className="mt-1 text-xs text-muted-foreground">{subject.professor??"Docente por atribuir"}</p>}</div>
             <select aria-label={label+" "+slot.inicio+" sala"} className={field} disabled={!lesson||busy||stale||unavailable} value={lesson?.sala_id??""} onChange={e=>{setItems(old=>old.map(i=>i.slot_id===slot.id?{...i,sala_id:e.target.value||null}:i));setDirty(true);}}><option value="">Sem sala</option>{snapshot.rooms.map(r=><option key={r.id} value={r.id}>{r.nome}</option>)}</select>
            </div>;
          })}
         </section>:null;
       })}
       <details className="text-sm"><summary className="cursor-pointer font-medium">Distribuição da carga lectiva</summary><div className="mt-2 space-y-1">{snapshot.subjects.map(s=><p key={s.id}>{s.nome}: {items.filter(i=>i.disciplina_id===s.id).length} / {s.carga??"—"} tempos</p>)}</div></details>
       <div className="flex flex-wrap gap-2">
         <button type="button" disabled={busy||stale||unavailable||!dirty} className={secondary} onClick={()=>void save(false)}><Save size={16}/>Guardar rascunho</button>
         <button type="button" disabled={busy||stale||unavailable||!items.length} className={primary} onClick={()=>void save(true)}><Check size={16}/>{snapshot.official_id?"Republicar horário":"Publicar horário"}</button>
       </div>
     </>}
     <button type="button" disabled={busy} className={secondary} onClick={()=>{if(!dirty||window.confirm("Descartar alterações locais e recarregar?"))void load();}}><RefreshCw size={16}/>Actualizar quadro</button>
   </>}
 </section>;
}

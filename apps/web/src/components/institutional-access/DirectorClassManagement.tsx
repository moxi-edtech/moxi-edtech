"use client";

import {useEffect,useRef,useState} from "react";
import {Plus,Pencil,Check} from "lucide-react";
import {cohortGroupLabel,initialCohortChoices,loadPublishedCohortGroups,validCohortChoices,type CohortChoices,type CohortGroup} from "@/lib/admission/curricular-cohort";

export type ClassChoice={id:string;nome:string;courseId:string;courseName:string};
export type ClassMetadata={id:string;nome:string;sala:string|null;capacity:number|null;updatedAt:string|null};
const field="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const action="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-medium text-white hover:brightness-95 disabled:opacity-50";

export default function DirectorClassManagement({schoolId,yearId,year,choices,polos,selected,onSaved}:{schoolId:string;yearId:string;year:number;choices:ClassChoice[];polos:{id:string;nome:string}[];selected:ClassMetadata|null;onSaved:(id?:string)=>void}){
 const [mode,setMode]=useState<"create"|"edit"|null>(null);
 const [classId,setClassId]=useState("");
 const choice=choices.find(c=>c.id===classId);
 const [turn,setTurn]=useState("M");
 const [polo,setPolo]=useState(polos.length===1?polos[0].id:"");
 const [quantity,setQuantity]=useState("1");
 const [name,setName]=useState(selected?.nome??"");
 const [room,setRoom]=useState(selected?.sala??"");
 const [capacity,setCapacity]=useState("35");
 const [groups,setGroups]=useState<CohortGroup[]|null>(null);
 const [options,setOptions]=useState<CohortChoices>({});
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const retry=useRef<{body:string;key:string}|null>(null);
 useEffect(()=>{
   if(mode!=="create"||!choice){setGroups(null);return;}
   let cancelled=false;
   setGroups(null);setOptions({});setMessage("");
   loadPublishedCohortGroups(schoolId,choice.courseId,yearId).then(data=>{
     if(cancelled)return;
     const next=data[choice.id];
     if(!next)throw new Error("Currículo publicado indisponível.");
     setGroups(next);setOptions(initialCohortChoices(next));
   }).catch(e=>{if(!cancelled)setMessage(e instanceof Error?e.message:"Currículo indisponível.");});
   return()=>{cancelled=true;};
 },[mode,schoolId,yearId,choice?.courseId,choice?.id]);
 const open=(next:"create"|"edit")=>{
   setMessage("");setMode(next);retry.current=null;
   if(next==="edit"&&selected){setName(selected.nome);setRoom(selected.sala??"");setCapacity(String(selected.capacity??35));}
   else{setCapacity("35");setClassId("");}
 };
 async function save(e:React.FormEvent){
   e.preventDefault();
   if(lock.current||!mode)return;
   const cap=Number(capacity);
   if(!Number.isInteger(cap)||cap<1||cap>(mode==="create"?80:200)){setMessage("Capacidade inválida.");return;}
   if(mode==="create"&&(!choice||!groups||!validCohortChoices(groups,options)))return;
   if(mode==="edit"&&!selected)return;
   lock.current=true;setBusy(true);setMessage("");
   try {
     const payload=mode==="create"?{
       cursoId:choice!.courseId,anoLetivo:year,capacidadeMaxima:cap,
       ...(polo?{poloId:polo}:{}),
       turmas:[{classeId:classId,turno:turn,quantidade:Number(quantity),opcoes_curriculares_turma:options}],
     }:{nome:name.trim(),sala:room.trim()||null,capacidade_maxima:cap,expected_updated_at:selected!.updatedAt};
     const body=JSON.stringify(payload);
     if(retry.current?.body!==body)retry.current={body,key:crypto.randomUUID()};
     const res=await fetch(mode==="create"?`/api/escola/${schoolId}/admin/turmas/generate`:`/api/escolas/${schoolId}/turmas/${selected!.id}`,{
       method:mode==="create"?"POST":"PATCH",headers:{"Content-Type":"application/json","Idempotency-Key":retry.current.key},body,
     });
     const json=await res.json();
     if(!res.ok||json.ok!==true)throw new Error(json.error||"Não foi possível guardar a turma.");
     const id=mode==="edit"?selected?.id:json.data?.turmas?.[0]?.id;
     setMode(null);retry.current=null;onSaved(typeof id==="string"?id:undefined);
   }catch(e){setMessage(e instanceof Error?e.message:"Não foi possível guardar.");}
   finally{lock.current=false;setBusy(false);}
 }
 return <section className="space-y-3 rounded-xl border border-border p-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="font-semibold text-klasse-green">Organização das turmas</h3>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={action} disabled={busy||!choices.length} onClick={()=>open("create")}><Plus size={16}/>Criar turmas</button>
      {selected&&<button type="button" className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm" disabled={busy} onClick={()=>open("edit")}><Pencil size={16}/>Editar turma</button>}
    </div>
   </div>
   {mode&&<form onSubmit={save} className="space-y-3 text-sm">
     {mode==="create"?<>
       <label className="block space-y-1"><span>Curso e classe</span><select className={field} value={classId} required disabled={busy} onChange={e=>setClassId(e.target.value)}><option value="">Seleccionar</option>{choices.map(c=><option key={c.id} value={c.id}>{c.courseName} — {c.nome}</option>)}</select></label>
       <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1"><span>Turno</span><select className={field} value={turn} disabled={busy} onChange={e=>setTurn(e.target.value)}><option value="M">Manhã</option><option value="T">Tarde</option><option value="N">Noite</option></select></label>
        <label className="space-y-1"><span>Quantidade total</span><input className={field} type="number" min={1} max={10} value={quantity} required disabled={busy} onChange={e=>setQuantity(e.target.value)}/></label>
       </div>
       {!!polos.length&&<label className="block space-y-1"><span>Polo</span><select className={field} value={polo} required disabled={busy} onChange={e=>setPolo(e.target.value)}><option value="">Seleccionar</option>{polos.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>}
       {groups?.map(g=><label key={g.key} className="block space-y-1"><span>{cohortGroupLabel(g.key)}</span><select required className={field} value={options[g.key]??""} disabled={busy} onChange={e=>setOptions(old=>({...old,[g.key]:e.target.value}))}><option value="">Seleccionar</option>{g.options.map(o=><option key={o.id} value={o.id}>{o.nome}</option>)}</select></label>)}
       <p className="text-muted-foreground">O gerador mantém as turmas existentes e cria as necessárias segundo o currículo publicado.</p>
     </>:<>
       <label className="block space-y-1"><span>Nome</span><input className={field} maxLength={120} required value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
       <label className="block space-y-1"><span>Sala de referência</span><input className={field} maxLength={120} value={room} disabled={busy} onChange={e=>setRoom(e.target.value)}/></label>
       <p className="text-muted-foreground">O código institucional, o ano, a classe e os registos académicos são preservados.</p>
     </>}
     <label className="block space-y-1"><span>Capacidade máxima</span><input className={field} type="number" min={1} max={mode==="create"?80:200} required value={capacity} disabled={busy} onChange={e=>setCapacity(e.target.value)}/></label>
     {message&&<p role="alert" className="text-destructive">{message}</p>}
     <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className="rounded-xl border border-border px-3 py-2" onClick={()=>setMode(null)}>Cancelar</button><button type="submit" className={action} disabled={busy||(mode==="create"&&(!choice||!groups||!validCohortChoices(groups,options)))}><Check size={16}/>{busy?"A guardar…":"Confirmar"}</button></div>
   </form>}
 </section>;
}

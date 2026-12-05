"use client";
import {useEffect,useState,useRef} from "react";
import {Save,RefreshCw,ChevronDown,ImagePlus,Trash2,AlertCircle} from "lucide-react";
import {markedCorrectionFields} from "@/lib/crm/intake-correction";
import {OnboardingCourses,type CourseDraft} from "./OnboardingCourses";
import {SchoolContactsFields} from "@/components/super-admin/SchoolContactsFields";
import {type SchoolContact} from "@/lib/crm/school-contacts";
import {schoolIntakeCommand,intakeLabels,type IntakeSection,type IntakeEntry} from "@/lib/crm/school-intake";
const fields=[["escola_nome","Nome da escola"],["escola_nif","NIF"],["escola_provincia","Província"],["escola_municipio","Município"],["escola_morada","Morada"],["escola_email","E-mail institucional"],["escola_tel","Telefone institucional"],["director_nome","Nome do director"],["director_tel","Telefone do director"]] as const;
const input="block min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";
const button="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
type EditorProps={section:IntakeSection;current?:IntakeEntry;initial:unknown;schoolName:string;logoAllowed:boolean;endpoint:string;onClose:()=>void;onComplete:(notice:string)=>Promise<void>;writeLock:{current:boolean};onWriting:(value:boolean)=>void;closeSignal:number;writing:boolean};
function IntakeEditor({section,current,initial,schoolName,logoAllowed,endpoint,onClose,onComplete,writeLock:lock,onWriting,closeSignal,writing}:EditorProps){
 const [busy,setBusy]=useState(false),[courseBusy,setCourseBusy]=useState(false),[error,setError]=useState(""),[dirty,setDirty]=useState(false);
 const [contacts,setContacts]=useState<SchoolContact[]>(()=>Array.isArray(initial)?initial as SchoolContact[]:[]);
 const structure=initial as {ano_letivo?:string;cursos_curriculares?:CourseDraft[]}|undefined;
 const [courses,setCourses]=useState<CourseDraft[]>(()=> (structure?.cursos_curriculares??[]).map((c,i)=>({...c,key:String(i)})));
 const [year,setYear]=useState(structure?.ano_letivo??"");
 const [logoFile,setLogoFile]=useState<File|null>(null),[logoAction,setLogoAction]=useState<"keep"|"replace"|"remove">("keep"),[localPreview,setLocalPreview]=useState<string|null>(null);
 useEffect(()=>{if(!logoFile){setLocalPreview(null);return;}const url=URL.createObjectURL(logoFile);setLocalPreview(url);return()=>URL.revokeObjectURL(url);},[logoFile]);
 const closeRef=useRef(0);
 function close(){if(busy||courseBusy||lock.current)return;if(dirty&&!window.confirm("Descartar as alterações não guardadas desta secção?"))return;onClose();}
 useEffect(()=>{if(closeSignal!==closeRef.current){closeRef.current=closeSignal;close();}},[closeSignal]);
 const marked=current?.status==="corrigir"?markedCorrectionFields(section,current.reason):[];
 const institution=initial as Record<string,unknown>|undefined;
 const s=section;
 const accessHeaders=():Record<string,string>=>{const access=new URLSearchParams(window.location.hash.slice(1)).get("acesso");return access?{"x-school-intake-access":access}:{};};
 return <form id={"intake-"+s} key={section} className="space-y-3 rounded-xl border border-border p-3 sm:p-4" onChange={()=>setDirty(true)} onSubmit={async e=>{e.preventDefault();if(lock.current||courseBusy)return;const f=new FormData(e.currentTarget);const data=section==="instituicao"?Object.fromEntries(fields.map(([k])=>[k,f.get(k)])):section==="contactos"?contacts:{ano_letivo:year,cursos_curriculares:courses.map(({key,...c})=>({...c,classes:c.classes.map(row=>({...row,disciplinas:row.disciplinas.map(v=>v.trim()).filter(Boolean)}))}))};const p=schoolIntakeCommand.safeParse({section,revision:current?.revision??0,data});if(!p.success){setError(p.error.issues[0]?.message??"Confira os campos.");return;}lock.current=true;onWriting(true);setBusy(true);setError("");try{const multipart=section==="instituicao"&&logoAction!=="keep";const payload=new FormData();if(multipart){payload.set("command",JSON.stringify(p.data));payload.set("logo_action",logoAction);if(logoFile)payload.set("logo",logoFile);}const r=await fetch(endpoint,{method:"POST",headers:{...(!multipart?{"Content-Type":"application/json"}:{}),...accessHeaders()},body:multipart?payload:JSON.stringify(p.data),cache:"no-store"});const out=await r.json();if(!r.ok)throw Error(out.error);await onComplete(current?.status==="corrigir"?"Correcção enviada. A equipa KLASSE fará a revisão.":"Informações guardadas. A equipa KLASSE fará a revisão.");}catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{lock.current=false;onWriting(false);setBusy(false);}}}>
   {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
   <fieldset disabled={busy} className="space-y-3">
   {section==="instituicao"&&logoAllowed&&<div className={"flex flex-wrap items-center gap-3 rounded-xl border p-3 "+(marked.includes("logo")?"border-rose-500":"border-border")}>
     <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-background">
       {(logoAction==="replace"?localPreview:logoAction==="keep"?current?.logo_preview:null)?<img alt="Logótipo da escola" className="h-full w-full object-contain p-1" src={(logoAction==="replace"?localPreview:current?.logo_preview)??undefined}/>:<ImagePlus size={28} className="text-muted-foreground"/>}
     </div>
     <div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-medium">Logótipo da escola <span className="font-normal text-muted-foreground">(opcional)</span></p><p className="text-xs text-muted-foreground">PNG, JPG ou WebP · até 2 MB</p>
       <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border px-3 text-sm focus-within:ring-4 focus-within:ring-klasse-gold/20"><ImagePlus size={16}/>{logoFile||current?.has_logo&&logoAction!=="remove"?"Substituir logótipo":"Carregar logótipo"}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(!f)return;if(!["image/png","image/jpeg","image/webp"].includes(f.type)||!f.size||f.size>2*1024*1024){setError("Use uma imagem PNG, JPG ou WebP até 2 MB.");return;}setError("");setLogoFile(f);setLogoAction("replace");setDirty(true);}}/></label>
       {(logoFile||current?.has_logo&&logoAction!=="remove")&&<button type="button" className="ml-2 inline-flex min-h-11 items-center gap-1 text-sm text-red-600" onClick={()=>{setLogoFile(null);setLogoAction(current?.has_logo?"remove":"keep");setDirty(true);}}><Trash2 size={16}/>Remover</button>}
       {logoFile&&<p className="break-all text-xs text-muted-foreground">{logoFile.name}</p>}
     </div>
   </div>}
   {section==="instituicao"&&<div className="grid gap-3 sm:grid-cols-2">{fields.map(([k,label])=><label key={k} className="text-sm">{label}{marked.includes(k)&&<span className="ml-2 text-xs font-medium text-rose-700 dark:text-rose-300">Corrigir</span>}<input aria-invalid={marked.includes(k)||undefined} className={input+(marked.includes(k)?" border-rose-500":"")} name={k} required type={k==="escola_email"?"email":"text"} defaultValue={String(institution?.[k]??(k==="escola_nome"?schoolName:""))}/></label>)}</div>}
   {section==="contactos"&&<SchoolContactsFields value={contacts} onChange={v=>{setContacts(v);setDirty(true);}} disabled={busy}/>}
   {section==="estrutura"&&<><label className="block text-sm">Ano lectivo{marked.includes("ano_letivo")&&<span className="ml-2 text-xs font-medium text-rose-700 dark:text-rose-300">Corrigir</span>}<input aria-invalid={marked.includes("ano_letivo")||undefined} className={input+(marked.includes("ano_letivo")?" border-rose-500":"")} value={year} onChange={e=>setYear(e.target.value)} inputMode="numeric" maxLength={4} required/></label><OnboardingCourses courses={courses} onChange={v=>{setCourses(v);setDirty(true);}} onBusyChange={setCourseBusy}/></>}
   </fieldset>
   <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={writing||busy||courseBusy}><Save size={16}/>{busy?"A guardar…":current?.status==="corrigir"?"Reenviar correcção":"Guardar e enviar"}</button><button type="button" disabled={writing||busy||courseBusy} className="rounded-xl border border-border px-4 py-2 text-sm" onClick={close}>Cancelar</button></div>
  </form>;
}
export default function SchoolIntakeForm({token,schoolName,onSaved,onCorrectionCount,refreshVersion=0}:{token:string;schoolName:string;onSaved:()=>void;onCorrectionCount?:(count:number)=>void;refreshVersion?:number}){
 const [entries,setEntries]=useState<IntakeEntry[]>([]),[loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [defaults,setDefaults]=useState<Partial<Record<IntakeSection,unknown>>>({});
 type Draft={entry?:IntakeEntry;initial:unknown;closeSignal:number};
 const [drafts,setDrafts]=useState<Partial<Record<IntakeSection,Draft>>>({});
 const [writing,setWriting]=useState(false),[logoAllowed,setLogoAllowed]=useState(false);
 const lock=useRef(false),generation=useRef(0),refreshing=useRef(false),retryAfter=useRef(0);
 const pendingCorrections=entries.filter(e=>e.status==="corrigir").length;
 useEffect(()=>{onCorrectionCount?.(pendingCorrections);},[pendingCorrections,onCorrectionCount]);
 const accessHeaders=():Record<string,string>=>{const access=new URLSearchParams(window.location.hash.slice(1)).get("acesso");return access?{"x-school-intake-access":access}:{};};
 const endpoint="/api/onboarding/acompanhar/"+encodeURIComponent(token)+"/informacoes";
 async function load(silent=false,afterSave=false){
  if(silent&&!afterSave&&(lock.current||refreshing.current||Date.now()<retryAfter.current))return;
  const g=++generation.current;refreshing.current=true;
  if(!silent){setLoading(true);setLoaded(false);setError("");}
  try{
   const r=await fetch(endpoint,{cache:"no-store",headers:accessHeaders()});const p=await r.json();
   if(g!==generation.current)return;
   if(r.status===429)retryAfter.current=Date.now()+600_000;
   if(!r.ok){
    if(!silent||[401,403,404].includes(r.status)){setEntries([]);setDefaults({});setDrafts({});setLoaded(false);}
    throw Error(p.error||"Não foi possível carregar.");
   }
   setEntries(p.entries??[]);setDefaults(p.defaults??{});setLogoAllowed(p.can_upload_logo===true);setLoaded(true);setError("");
  }catch(e){if(g===generation.current){if(!silent){setEntries([]);setDefaults({});}setError(e instanceof Error?e.message:"Não foi possível carregar.");}}
  finally{if(g===generation.current){refreshing.current=false;if(!silent)setLoading(false);}}
 }
 useEffect(()=>{setDrafts({});setEntries([]);retryAfter.current=0;void load();return()=>{generation.current++;refreshing.current=false;};},[endpoint]);
 // Read only while visible, at a low cadence (the public endpoint is rate-limited).
 // Open editors retain immutable initial snapshots and CAS revisions.
 useEffect(()=>{
  const refresh=()=>{if(document.visibilityState==="visible")void load(true);};
  window.addEventListener("focus",refresh);window.addEventListener("pageshow",refresh);
  document.addEventListener("visibilitychange",refresh);
  const timer=window.setInterval(refresh,60_000);
  return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refresh);window.clearInterval(timer);};
 },[endpoint]);
 useEffect(()=>{if(refreshVersion>0)void load(true);},[refreshVersion]);
 return <section id="informacoes-implementacao" className="scroll-mt-24 space-y-3 rounded-xl border border-border bg-card p-4 sm:p-6">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Informações para implementação</h2>{!onCorrectionCount&&pendingCorrections>0&&<p role="status" className="mt-1 text-sm text-foreground">{pendingCorrections===1?"1 informação por corrigir":pendingCorrections+" informações por corrigir"}</p>}</div><button type="button" disabled={writing||loading} onClick={()=>void load(true)} className="inline-flex items-center gap-2 text-sm"><RefreshCw size={16}/>Actualizar</button></div>
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
  {loading?<p>A carregar informações…</p>:Object.entries(intakeLabels).map(([k,label])=>{
   const s=k as IntakeSection,e=entries.find(v=>v.section===s),draft=drafts[s],expanded=!!draft;
   return <div key={s} className="border-b border-border py-3 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{label}</p><p className={e?.status==="corrigir"?"inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-300":"text-xs text-muted-foreground"}>{e?.status==="corrigir"&&<AlertCircle size={14}/>} {e?.status==="aprovado"?"Validado":e?.status==="corrigir"?"A corrigir":e?"Enviado · em revisão":"Por preencher"}</p>{e?.status==="corrigir"&&e.reason&&<p className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-rose-500/30 bg-rose-500/5 p-2 text-sm text-foreground">{e.reason}</p>}</div><button type="button" aria-expanded={expanded} aria-controls={expanded?"intake-"+s:undefined} disabled={writing||!loaded} className={"inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm "+(!expanded&&e?.status==="corrigir"?"bg-klasse-gold font-semibold text-klasse-gold-900":"border border-border")} onClick={()=>setDrafts(previous=>expanded?{...previous,[s]:{...previous[s]!,closeSignal:previous[s]!.closeSignal+1}}:{...previous,[s]:{entry:e,initial:e?e.data:defaults[s],closeSignal:0}})}>{expanded?"Fechar":e?.status==="corrigir"?"Corrigir":e?"Rever":"Preencher"}<ChevronDown size={16} className={expanded?"rotate-180":""}/></button></div>
  {draft&&<IntakeEditor key={s} section={s} current={draft.entry} initial={draft.initial} schoolName={schoolName} logoAllowed={logoAllowed} endpoint={endpoint} writeLock={lock} onWriting={setWriting} writing={writing} closeSignal={draft.closeSignal} onClose={()=>setDrafts(previous=>{const next={...previous};delete next[s];return next;})} onComplete={async message=>{setDrafts(previous=>{const next={...previous};delete next[s];return next;});setNotice(message);await load(true,true);onSaved();}}/>}
   </div>})}
 </section>;
}

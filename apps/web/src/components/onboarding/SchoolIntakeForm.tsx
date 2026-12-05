"use client";
import {useEffect,useState,useRef} from "react";
import {Save,RefreshCw,ChevronDown,ImagePlus,Trash2} from "lucide-react";
import {OnboardingCourses,type CourseDraft} from "./OnboardingCourses";
import {SchoolContactsFields} from "@/components/super-admin/SchoolContactsFields";
import {type SchoolContact} from "@/lib/crm/school-contacts";
import {schoolIntakeCommand,intakeLabels,type IntakeSection,type IntakeEntry} from "@/lib/crm/school-intake";
const fields=[["escola_nome","Nome da escola"],["escola_nif","NIF"],["escola_provincia","Província"],["escola_municipio","Município"],["escola_morada","Morada"],["escola_email","E-mail institucional"],["escola_tel","Telefone institucional"],["director_nome","Nome do director"],["director_tel","Telefone do director"]] as const;
const input="block min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";
const button="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
export default function SchoolIntakeForm({token,schoolName,onSaved}:{token:string;schoolName:string;onSaved:()=>void}){
 const [entries,setEntries]=useState<IntakeEntry[]>([]),[loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [defaults,setDefaults]=useState<Partial<Record<IntakeSection,unknown>>>({});
 const [section,setSection]=useState<IntakeSection|null>(null),[busy,setBusy]=useState(false),[courseBusy,setCourseBusy]=useState(false);
 const [contacts,setContacts]=useState<SchoolContact[]>([]),[courses,setCourses]=useState<CourseDraft[]>([]),[year,setYear]=useState("");
 const [logoAllowed,setLogoAllowed]=useState(false),[logoFile,setLogoFile]=useState<File|null>(null),[logoAction,setLogoAction]=useState<"keep"|"replace"|"remove">("keep"),[localPreview,setLocalPreview]=useState<string|null>(null),[dirty,setDirty]=useState(false);
 useEffect(()=>{if(!logoFile){setLocalPreview(null);return;}const url=URL.createObjectURL(logoFile);setLocalPreview(url);return()=>URL.revokeObjectURL(url);},[logoFile]);
 function close(){if(dirty&&!window.confirm("Descartar as alterações não guardadas?"))return;setSection(null);setError("");setLogoFile(null);setDirty(false);}
 const lock=useRef(false),generation=useRef(0);
 const accessHeaders=():Record<string,string>=>{const access=new URLSearchParams(window.location.hash.slice(1)).get("acesso");return access?{"x-school-intake-access":access}:{};};
 const endpoint="/api/onboarding/acompanhar/"+encodeURIComponent(token)+"/informacoes";
 async function load(){const g=++generation.current;setLoading(true);setLoaded(false);setError("");try{const r=await fetch(endpoint,{cache:"no-store",headers:accessHeaders()});const p=await r.json();if(!r.ok)throw Error(p.error);if(g===generation.current){setEntries(p.entries??[]);setDefaults(p.defaults??{});setLogoAllowed(p.can_upload_logo===true);setLoaded(true);}}catch(e){if(g===generation.current){setEntries([]);setDefaults({});setError(e instanceof Error?e.message:"Não foi possível carregar.");}}finally{if(g===generation.current)setLoading(false);}}
 useEffect(()=>{setSection(null);void load();return()=>{generation.current++;};},[endpoint]);
 function edit(s:IntakeSection){const e=entries.find(v=>v.section===s);const data=e?e.data:defaults[s];setError("");setNotice("");setDirty(false);setLogoFile(null);setLogoAction("keep");setSection(s);if(s==="contactos")setContacts(Array.isArray(data)?data as SchoolContact[]:[]);if(s==="estrutura"){const v=data as {ano_letivo?:string;cursos_curriculares?:CourseDraft[]}|undefined;setYear(v?.ano_letivo??"");setCourses((v?.cursos_curriculares??[]).map((c,i)=>({...c,key:String(i)})));}}
 const current=entries.find(e=>e.section===section);
 const institution=(current?current.data:defaults.instituicao) as Record<string,unknown>|undefined;
 return <section className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-6">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Informações para implementação</h2><button type="button" disabled={busy||!!section} onClick={()=>void load()} className="inline-flex items-center gap-2 text-sm"><RefreshCw size={16}/>Actualizar</button></div>
  {error&&!section&&<p role="alert" className="text-sm text-red-600">{error}</p>}{notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
  {loading?<p>A carregar informações…</p>:Object.entries(intakeLabels).map(([k,label])=>{
   const s=k as IntakeSection,e=entries.find(v=>v.section===s),expanded=section===s;
   return <div key={s} className="border-b border-border py-3 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{label}</p><p className="text-xs text-muted-foreground">{e?.status==="aprovado"?"Validado":e?.status==="corrigir"?"A corrigir":e?"Enviado · em revisão":"Por preencher"}</p>{e?.reason&&<p className="text-sm text-red-600">{e.reason}</p>}</div><button type="button" aria-expanded={expanded} aria-controls={expanded?"intake-"+s:undefined} disabled={busy||courseBusy||(!expanded&&!!section)||!loaded} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>expanded?close():edit(s)}>{expanded?"Fechar":e?"Rever":"Preencher"}<ChevronDown size={16} className={expanded?"rotate-180":""}/></button></div>
  {expanded&&section&&<form id={"intake-"+s} key={section} className="space-y-3 rounded-xl border border-border p-3 sm:p-4" onChange={()=>setDirty(true)} onSubmit={async e=>{e.preventDefault();if(lock.current||courseBusy)return;const f=new FormData(e.currentTarget);const data=section==="instituicao"?Object.fromEntries(fields.map(([k])=>[k,f.get(k)])):section==="contactos"?contacts:{ano_letivo:year,cursos_curriculares:courses.map(({key,...c})=>({...c,classes:c.classes.map(row=>({...row,disciplinas:row.disciplinas.map(v=>v.trim()).filter(Boolean)}))}))};const p=schoolIntakeCommand.safeParse({section,revision:current?.revision??0,data});if(!p.success){setError(p.error.issues[0]?.message??"Confira os campos.");return;}lock.current=true;setBusy(true);setError("");try{const multipart=section==="instituicao"&&logoAction!=="keep";const payload=new FormData();if(multipart){payload.set("command",JSON.stringify(p.data));payload.set("logo_action",logoAction);if(logoFile)payload.set("logo",logoFile);}const r=await fetch(endpoint,{method:"POST",headers:{...(!multipart?{"Content-Type":"application/json"}:{}),...accessHeaders()},body:multipart?payload:JSON.stringify(p.data),cache:"no-store"});const out=await r.json();if(!r.ok)throw Error(out.error);setSection(null);setDirty(false);setLogoFile(null);setNotice("Informações guardadas. A equipa KLASSE fará a revisão.");await load();onSaved();}catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{lock.current=false;setBusy(false);}}}>
   {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
   <fieldset disabled={busy} className="space-y-3">
   {section==="instituicao"&&logoAllowed&&<div className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
     <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-background">
       {(logoAction==="replace"?localPreview:logoAction==="keep"?current?.logo_preview:null)?<img alt="Logótipo da escola" className="h-full w-full object-contain p-1" src={(logoAction==="replace"?localPreview:current?.logo_preview)??undefined}/>:<ImagePlus size={28} className="text-muted-foreground"/>}
     </div>
     <div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-medium">Logótipo da escola <span className="font-normal text-muted-foreground">(opcional)</span></p><p className="text-xs text-muted-foreground">PNG, JPG ou WebP · até 2 MB</p>
       <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border px-3 text-sm focus-within:ring-4 focus-within:ring-klasse-gold/20"><ImagePlus size={16}/>{logoFile||current?.has_logo&&logoAction!=="remove"?"Substituir logótipo":"Carregar logótipo"}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(!f)return;if(!["image/png","image/jpeg","image/webp"].includes(f.type)||!f.size||f.size>2*1024*1024){setError("Use uma imagem PNG, JPG ou WebP até 2 MB.");return;}setError("");setLogoFile(f);setLogoAction("replace");setDirty(true);}}/></label>
       {(logoFile||current?.has_logo&&logoAction!=="remove")&&<button type="button" className="ml-2 inline-flex min-h-11 items-center gap-1 text-sm text-red-600" onClick={()=>{setLogoFile(null);setLogoAction(current?.has_logo?"remove":"keep");setDirty(true);}}><Trash2 size={16}/>Remover</button>}
       {logoFile&&<p className="break-all text-xs text-muted-foreground">{logoFile.name}</p>}
     </div>
   </div>}
   {section==="instituicao"&&<div className="grid gap-3 sm:grid-cols-2">{fields.map(([k,label])=><label key={k} className="text-sm">{label}<input className={input} name={k} required type={k==="escola_email"?"email":"text"} defaultValue={String(institution?.[k]??(k==="escola_nome"?schoolName:""))}/></label>)}</div>}
   {section==="contactos"&&<SchoolContactsFields value={contacts} onChange={v=>{setContacts(v);setDirty(true);}} disabled={busy}/>}
   {section==="estrutura"&&<><label className="block text-sm">Ano lectivo<input className={input} value={year} onChange={e=>setYear(e.target.value)} inputMode="numeric" maxLength={4} required/></label><OnboardingCourses courses={courses} onChange={v=>{setCourses(v);setDirty(true);}} onBusyChange={setCourseBusy}/></>}
   </fieldset>
   <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={busy||courseBusy}><Save size={16}/>{busy?"A guardar…":"Guardar e enviar"}</button><button type="button" disabled={busy||courseBusy} className="rounded-xl border border-border px-4 py-2 text-sm" onClick={close}>Cancelar</button></div>
  </form>}
   </div>})}
 </section>;
}

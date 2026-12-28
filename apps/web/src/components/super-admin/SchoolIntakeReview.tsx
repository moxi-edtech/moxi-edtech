"use client";
import {correctionFields,correctionReason} from "@/lib/crm/intake-correction";
import {useCrmVisibleRefresh} from "./useCrmVisibleRefresh";
import {useEffect,useState,useRef} from "react";
import {intakeLabels,type IntakeEntry} from "@/lib/crm/school-intake";
import {contactPositionLabel,schoolContactsSchema,suggestedAccessProfiles} from "@/lib/crm/school-contacts";
import {onboardingCoursesSchema} from "@/lib/crm/onboarding-courses";
const labels:Record<string,string>={escola_nome:"Nome",escola_nif:"NIF",escola_provincia:"Província",escola_municipio:"Município",escola_morada:"Morada",escola_email:"E-mail",escola_tel:"Telefone",director_nome:"Director",director_tel:"Telefone do director"};
function Details({entry}:{entry:IntakeEntry}){
 if(entry.section==="contactos"){
  const parsed=schoolContactsSchema.safeParse(entry.data);
  if(!parsed.success)return <p className="text-sm text-red-600">Contactos inválidos. Solicite uma correcção.</p>;
  return <ul className="space-y-2 text-sm">{parsed.data.map(c=><li key={c.email}><strong>{c.nome}</strong> · {contactPositionLabel(c)}{c.departamento ? " · "+c.departamento : ""}<p className="break-all text-muted-foreground">{c.email} · {c.telefone}</p><p className="text-muted-foreground">Perfil pretendido: {c.perfil_sugerido ? suggestedAccessProfiles[c.perfil_sugerido] : "Por definir"}</p></li>)}</ul>;
 }
 const v=entry.data as Record<string,unknown>;
 if(entry.section==="estrutura"){const parsed=onboardingCoursesSchema.safeParse(v.cursos_curriculares);return <div className="space-y-2 text-sm"><p>Ano lectivo: {String(v.ano_letivo??"")}</p>{parsed.success&&parsed.data.map((c,i)=><div key={i}><strong>{c.nome}</strong>{c.classes.map((row,j)=><p key={j}>{row.classe}: {row.disciplinas.join(", ")}{row.turmas?.map(t=>" · "+t.turma+" / "+t.turno+" / "+t.sala)}</p>)}</div>)}</div>;}
 return <><div className="flex items-center gap-3 text-sm">{entry.has_logo&&(entry.logo_preview?<img src={entry.logo_preview} alt="Logótipo enviado pela escola" className="h-20 w-20 rounded-xl border border-border object-contain p-1"/>:<span>Logótipo enviado · actualize para visualizar.</span>)}</div><dl className="grid gap-2 text-sm sm:grid-cols-2">{Object.entries(v).map(([k,x])=><div key={k}><dt className="text-muted-foreground">{labels[k]??k}</dt><dd className="break-words">{String(x??"")}</dd></div>)}</dl></>;
}
export default function SchoolIntakeReview({id,onReviewed,disabled=false,expanded=false}:{id:string;onReviewed:()=>void;disabled?:boolean;expanded?:boolean}){
 const [entries,setEntries]=useState<IntakeEntry[]>([]),[stamp,setStamp]=useState<string|null>(null),[status,setStatus]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [reason,setReason]=useState<Record<string,string>>({});
 const [selected,setSelected]=useState<Record<string,string[]>>({});
 const [returning,setReturning]=useState<Record<string,boolean>>({});const lock=useRef(false),generation=useRef(0);
 const root=useRef<HTMLElement>(null),refreshing=useRef(false),readController=useRef<AbortController|null>(null);
 const [loaded,setLoaded]=useState(false);
 const endpoint="/api/super-admin/onboarding/"+encodeURIComponent(id)+"/informacoes";
 async function load(silent=false){
  readController.current?.abort();const ctrl=new AbortController();readController.current=ctrl;
  const g=++generation.current;setError("");
  try{
   const r=await fetch(endpoint,{cache:"no-store",signal:ctrl.signal});const p=await r.json();
   if(g!==generation.current)return;
   if(!r.ok){
    if(r.status===401||r.status===403||r.status===404){setEntries([]);setStatus("");setStamp(null);}
    throw Error(p.error||"Não foi possível carregar.");
   }
   setEntries(p.entries??[]);setStamp(p.request.updated_at);setStatus(p.request.status);
   // A reason belongs to a particular revision, never carry it to newer data.
   setReason(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>(p.entries??[]).some((e:IntakeEntry)=>key===e.section+":"+e.revision))));
   setSelected(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>(p.entries??[]).some((e:IntakeEntry)=>key===e.section+":"+e.revision&&e.status==="pendente"))));
   setLoaded(true);
  }catch(e){if(g===generation.current){if(!silent){setEntries([]);setStatus("");setStamp(null);}setError(e instanceof Error?e.message:"Não foi possível carregar.");}}
 }
 useEffect(()=>{setEntries([]);setStatus("");setReason({});setSelected({});setReturning({});setLoaded(false);void load();return()=>{readController.current?.abort();generation.current++;};},[endpoint]);
 useCrmVisibleRefresh(root,()=>{
  if(lock.current||refreshing.current)return;
  refreshing.current=true;
  void load(true).finally(()=>{refreshing.current=false;});
 });
 async function review(e:IntakeEntry,decision:"aprovado"|"corrigir"){if(lock.current||disabled)return;if(decision==="aprovado"&&!window.confirm("Aplicar estes dados ao pedido de implementação? Confira os contactos e a estrutura antes de confirmar."))return;lock.current=true;readController.current?.abort();++generation.current;setBusy(true);setError("");try{const r=await fetch(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({section:e.section,revision:e.revision,decision,reason:decision==="corrigir"?correctionReason(e.section,selected[e.section+":"+e.revision]??[],reason[e.section+":"+e.revision]??""):"",updated_at:stamp})});const p=await r.json();if(!r.ok)throw Error(p.error);await load(true);onReviewed();}catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{lock.current=false;setBusy(false);}}
 async function applyLogo(){if(lock.current)return;lock.current=true;readController.current?.abort();++generation.current;setBusy(true);setError("");try{const response=await fetch(endpoint,{method:"POST"});if(!response.ok)throw Error("Não foi possível aplicar o logótipo. Tente novamente.");await load(true);onReviewed();}catch(e){setError(e instanceof Error?e.message:"Não foi possível aplicar.");}finally{lock.current=false;setBusy(false);}}
 return <section ref={root} className="space-y-3 rounded-xl border border-border bg-card p-4"><div className="flex justify-between gap-2"><div><h3 className="font-semibold">Informações enviadas pela escola</h3>{entries.some(e=>e.status==="pendente")&&<p className="text-xs text-muted-foreground">{entries.filter(e=>e.status==="pendente").length} por validar</p>}</div><button type="button" disabled={busy} onClick={()=>void load(true)} className="text-sm">Actualizar</button></div>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{!loaded&&!error&&<p role="status" className="text-sm text-muted-foreground">A carregar informações…</p>}{loaded&&!entries.length&&!error&&<p className="text-sm text-muted-foreground">Ainda não há informações enviadas.</p>}{entries.map(e=><details key={e.section+":"+e.revision} open={expanded?true:undefined} className="space-y-3 rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-semibold">{intakeLabels[e.section]} · {e.status==="aprovado"?"Validado":e.status==="corrigir"?"A corrigir":"Por validar"}</summary><p className="text-xs text-muted-foreground">{new Date(e.updated_at).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p><Details entry={e}/>{!disabled&&status==="activo"&&e.section==="instituicao"&&e.status==="aprovado"&&e.has_logo&&<button type="button" disabled={busy} className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>void applyLogo()}>Aplicar logótipo à escola</button>}{e.reason&&<p className="whitespace-pre-wrap break-words text-sm">{e.reason}</p>}{!disabled&&["pendente","em_configuracao"].includes(status)&&e.status==="pendente"&&<div className="space-y-2"><button type="button" disabled={busy||!!returning[e.section+":"+e.revision]} className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900" onClick={()=>void review(e,"aprovado")}>Validar e aplicar</button><button type="button" disabled={busy} className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>setReturning(v=>({...v,[e.section+":"+e.revision]:!v[e.section+":"+e.revision]}))}>{returning[e.section+":"+e.revision]?"Fechar correcção":"Preparar correcção"}</button>{returning[e.section+":"+e.revision]&&<div className="space-y-3 rounded-xl border border-border p-3"><fieldset disabled={busy} className="space-y-2"><legend className="text-sm font-medium">Campos a corrigir (opcional)</legend><div className="grid gap-2 sm:grid-cols-2">{Object.entries(correctionFields[e.section]).map(([key,label])=><label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={(selected[e.section+":"+e.revision]??[]).includes(key)} onChange={v=>setSelected(previous=>{const id=e.section+":"+e.revision;const old=previous[id]??[];return {...previous,[id]:v.target.checked?[...old,key]:old.filter(k=>k!==key)};})}/>{label}</label>)}</div></fieldset><label className="block text-sm">Motivo da correcção<textarea maxLength={500} className="block w-full rounded-xl border border-border bg-background p-2" value={reason[e.section+":"+e.revision]??""} onChange={v=>setReason(s=>({...s,[e.section+":"+e.revision]:v.target.value}))}/></label><p className="text-xs text-muted-foreground">{correctionReason(e.section,selected[e.section+":"+e.revision]??[],reason[e.section+":"+e.revision]??"").length}/500</p><button type="button" disabled={busy||(reason[e.section+":"+e.revision]??"").trim().length<2||correctionReason(e.section,selected[e.section+":"+e.revision]??[],reason[e.section+":"+e.revision]??"").length>500} className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>void review(e,"corrigir")}>Pedir correcção</button></div>}</div>}</details>)}</section>;
}

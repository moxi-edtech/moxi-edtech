"use client";

import { useCallback,useEffect,useRef,useState,type FormEvent } from "react";
import { FileText,Download,ArrowRight,Save,Plus } from "lucide-react";
import SchoolPortalLinks from "./SchoolPortalLinks";
import SchoolMessages from "./SchoolMessages";
import {schoolTrackingUrl,onboardingAdminPath} from "@/lib/crm/school-links";
import { ModalShell } from "@/components/ui/ModalShell";
import { useSuperAdminWorkspace,useWorkspaceGuard,WorkspaceLink } from "./workspace-navigation";
import { CRM_PRESET_OPTIONS,crmLevels,proposalStatuses,crmCommercialSchema } from "@/lib/crm/commercial-fiche";
import { commercialStages,commercialStatusLabel } from "@/lib/crm/commercial-labels";

type Contact={nome?:string;email?:string;telefone?:string};
type Lead={
 id:string;nome_escola:string;nome_contacto:string|null;telefone:string|null;email:string|null;segmento:string|null;
 alunos_estimados:number|null;plano_estimado:string|null;trial_days:number|null;taxa_ativacao:number|null;mensalidade_kz:number|null;
 commercial_status:string;etapa:string;motivo_perda:string|null;curriculum_preset:string|null;niveis_ensino:string[]|null;
 contacto_secretaria:Contact|null;contacto_financeiro:Contact|null;contacto_pedagogico:Contact|null;
 proposal_file_name:string|null;onboarding_request_id:string|null;updated_at:string|null;archived_at:string|null;
};
type Proposal={id:string;source:string;created_at:string;has_attachment:boolean;snapshot:{status?:string;plano_estimado?:string;mensalidade_kz?:number|null;taxa_ativacao?:number|null;proposal_file_name?:string|null}};
type Onboarding={id:string;tracking_token:string|null;status:string};
type Event={id:number;created_at:string|null;acao:string;actor:string;notes:string|null;file_name:string|null;stage:string|null;commercial_status:string|null};
const labels:Record<string,string>={CRM_LEAD_ARCHIVED:"Lead arquivado",CRM_LEAD_RESTORED:"Lead restaurado",CRM_INTERNAL_INTERACTION:"Interacção registada",CRM_LEAD_COMMERCIAL_UPDATED:"Condições comerciais actualizadas",CRM_LEAD_PROPOSAL_UPLOADED:"Proposta anexada",CRM_LEAD_CONVERTED_TO_ONBOARDING:"Activação iniciada",CRM_LEAD_STAGE_MOVE:"Etapa alterada",CRM_LEAD_CREATED:"Oportunidade criada",CRM_INTERNAL_INSERT:"Oportunidade registada",CRM_INTERNAL_UPDATE:"Acompanhamento actualizado",CRM_INTERNAL_STAFF_EDIT:"Acompanhamento actualizado",CRM_INTERNAL_STAFF_CREATE:"Oportunidade registada"};
const field="block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const contactRoles=[["contacto_secretaria","Secretaria"],["contacto_financeiro","Financeiro"],["contacto_pedagogico","Pedagógico"]] as const;
export default function CommercialLeadFiche({id,onClose,onChanged}:{id:string;onClose:()=>void;onChanged:()=>void}){
 const [lead,setLead]=useState<Lead|null>(null);
 const [history,setHistory]=useState<Event[]>([]);
 const [proposals,setProposals]=useState<Proposal[]>([]);
 const [onboarding,setOnboarding]=useState<Onboarding|null>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [dirty,setDirty]=useState(false);
 const [error,setError]=useState("");
 const [note,setNote]=useState("");
 const [file,setFile]=useState<File|null>(null);
 const [tab,setTab]=useState<"ficha"|"propostas"|"historico"|"mensagens">("ficha");
 const lock=useRef(false);
 const workspace=useSuperAdminWorkspace();
 useWorkspaceGuard("commercial-fiche",busy,dirty||!!file||!!note.trim());
 const endpoint=`/api/super-admin/crm/leads/${encodeURIComponent(id)}`;
 const load=useCallback(async(signal?:AbortSignal)=>{
   setLoading(true);
   try{
    const r=await fetch(endpoint,{cache:"no-store",signal});const p=await r.json();
    if(signal?.aborted)return;
    if(!r.ok){setLead(null);setError(p.error||"Não foi possível carregar.");return;}
    setLead(p.lead);setHistory(p.history);setProposals(p.proposals??[]);setOnboarding(p.onboarding??null);setDirty(false);
   }catch{if(!signal?.aborted){setLead(null);setError("Não foi possível carregar a ficha.");}}
   finally{if(!signal?.aborted)setLoading(false);}
 },[endpoint]);
 useEffect(()=>{const ctrl=new AbortController();void load(ctrl.signal);return()=>ctrl.abort();},[load]);
 const run=async(url:string,options:RequestInit,after?:(p:{id?:string})=>void)=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{
   const r=await fetch(url,{...options,cache:"no-store"});const p=await r.json();
   if(!r.ok){if(r.status===401||r.status===403)setLead(null);setError(p.error||"Não foi possível concluir.");return;}
   setDirty(false);await load();onChanged();after?.(p);
  }catch{setError("Não foi possível concluir a operação.");}
  finally{lock.current=false;setBusy(false);}
 };
 const post=(action:string,data:unknown,after?:(p:{id?:string})=>void)=>lead&&run(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,updated_at:lead.updated_at,data})},after);
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  const val=(key:string)=>String(f.get(key)??"");
  const number=(key:string)=>val(key).trim()===""?NaN:Number(val(key));
  const contacts=Object.fromEntries(contactRoles.map(([key])=>{const value={nome:val(key+"_nome"),email:val(key+"_email"),telefone:val(key+"_telefone")};return [key,Object.values(value).some(Boolean)?value:null];}));
  const result=crmCommercialSchema.safeParse({nome_escola:val("nome_escola"),nome_contacto:val("nome_contacto"),telefone:val("telefone"),email:val("email"),segmento:val("segmento"),alunos_estimados:number("alunos_estimados"),plano_estimado:val("plano_estimado"),trial_days:number("trial_days"),taxa_ativacao:number("taxa_ativacao"),mensalidade_kz:number("mensalidade_kz"),commercial_status:val("commercial_status"),etapa:val("etapa"),motivo_perda:val("motivo_perda"),curriculum_preset:val("curriculum_preset"),niveis_ensino:f.getAll("niveis_ensino"),...contacts});
  if(!result.success){setError(result.error.issues[0]?.message||"Confira os campos.");return;}
  void post("save",result.data);
 }
 const ready=!!lead&&!!lead.plano_estimado&&(lead.alunos_estimados??0)>0&&(lead.mensalidade_kz??0)>0&&lead.taxa_ativacao!==null&&lead.trial_days!==null;
 const converted=!!lead?.onboarding_request_id;
 const readonly=converted||!!lead?.archived_at;
 const trackingUrl=schoolTrackingUrl(onboarding?.tracking_token,onboarding?.status);
 const close=()=>{if(busy)return;if((dirty||file||note.trim())&&!window.confirm("Descartar as alterações não guardadas?"))return;onClose();};
 const input=(name:string,label:string,value:string|number|null,type="text",required=false)=><label className="space-y-1">{label}<input className={field} name={name} type={type} defaultValue={value??""} required={required} {...(type==="number"?{min:0,step:1,max:name==="trial_days"?30:100000000}:{maxLength:255})}/></label>;
 const select=(name:string,label:string,value:string|null,options:Record<string,string>)=><label className="space-y-1">{label}<select className={field} name={name} defaultValue={value??""} required><option value="" disabled>Seleccionar</option>{Object.entries(options).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>;
 return <ModalShell open title={lead?.nome_escola||"Ficha comercial"} onClose={close} size="wide" mobileFullscreen>
  {error&&<p role="alert" className="mb-3 rounded-xl border border-red-300 p-3 text-sm text-red-600">{error}</p>}
  {loading?<p role="status">A carregar ficha…</p>:!lead?<button className={secondary} onClick={()=>void load()}>Actualizar</button>:<>
   <nav className="mb-4 flex flex-wrap gap-2" aria-label="Ficha comercial">{([["ficha","Dados e condições"],["propostas","Propostas"],["historico","Histórico"],["mensagens","Mensagens"]] as const).filter(([k])=>k!=="mensagens"||!!onboarding).map(([k,v])=><button key={k} className={secondary} aria-pressed={tab===k} disabled={busy||dirty} onClick={()=>{setError("");setTab(k);}}>{v}</button>)}</nav>
   {lead.archived_at&&<p className="mb-3 text-sm text-muted-foreground">Lead arquivado — restaure na lista para editar.</p>}
   {onboarding&&<div className="mb-4 space-y-2"><WorkspaceLink href={onboardingAdminPath(onboarding.id)} className={secondary}>Ver activação<ArrowRight className="h-4 w-4"/></WorkspaceLink>{trackingUrl&&<SchoolPortalLinks url={trackingUrl}/>}</div>}
   {converted&&!onboarding&&<p role="alert" className="text-red-600">O vínculo de activação precisa de revisão.</p>}
   {tab==="ficha"&&<form key={lead.updated_at??lead.id} onChange={()=>setDirty(true)} onSubmit={save} className="space-y-5 text-sm">
    <fieldset disabled={busy||readonly} className="grid gap-3 sm:grid-cols-2">
     <legend className="mb-2 font-semibold text-klasse-green">Dados da escola</legend>
     {input("nome_escola","Escola",lead.nome_escola,"text",true)}{input("nome_contacto","Responsável",lead.nome_contacto)}
     {input("telefone","Telefone",lead.telefone,"tel")}{input("email","E-mail",lead.email,"email")}
     {select("segmento","Tipo de escola",lead.segmento,{privada:"Privada",publica:"Pública",comparticipada:"Comparticipada"})}
     {input("alunos_estimados","Alunos estimados",lead.alunos_estimados,"number",true)}
    </fieldset>
    <fieldset disabled={busy||readonly} className="grid gap-3 sm:grid-cols-2">
     <legend className="mb-2 font-semibold text-klasse-green">Condições negociadas</legend>
     {select("plano_estimado","Plano",lead.plano_estimado,{essencial:"Essencial",profissional:"Profissional",premium:"Premium"})}
     {input("mensalidade_kz","Mensalidade (Kz)",lead.mensalidade_kz,"number",true)}
     {input("taxa_ativacao","Taxa de activação (Kz)",lead.taxa_ativacao,"number",true)}
     {input("trial_days","Dias de teste",lead.trial_days,"number",true)}
     {select("commercial_status","Estado comercial",lead.commercial_status,proposalStatuses)}
     {select("etapa","Etapa",lead.etapa,commercialStages)}
     <label className="sm:col-span-2">Motivo de perda (se aplicável)<textarea className={field} name="motivo_perda" maxLength={2000} defaultValue={lead.motivo_perda??""}/></label>
    </fieldset>
    <fieldset disabled={busy||readonly} className="space-y-3">
     <legend className="mb-2 font-semibold text-klasse-green">Estrutura académica</legend>
     <label>Modelo curricular<select className={field} name="curriculum_preset" defaultValue={lead.curriculum_preset??""}><option value="">Por definir</option>{CRM_PRESET_OPTIONS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
     <div className="flex flex-wrap gap-3">{Object.entries(crmLevels).map(([k,v])=><label className="flex items-center gap-2" key={k}><input name="niveis_ensino" value={k} type="checkbox" defaultChecked={lead.niveis_ensino?.includes(k)}/>{v}</label>)}</div>
    </fieldset>
    {contactRoles.map(([key,label])=><fieldset key={key} disabled={busy||readonly} className="grid gap-3 sm:grid-cols-3"><legend className="mb-2 font-semibold text-klasse-green">{label}</legend>{input(key+"_nome","Nome",lead[key]?.nome??"")}{input(key+"_email","E-mail",lead[key]?.email??"","email")}{input(key+"_telefone","Telefone",lead[key]?.telefone??"","tel")}</fieldset>)}
    {!readonly&&<div className="flex flex-wrap justify-end gap-2"><button type="button" className={secondary} disabled={busy||!dirty} onClick={()=>void load()}>Descartar</button><button className={primary} disabled={busy||!dirty}><Save className="h-4 w-4"/>Guardar ficha</button></div>}
    {!readonly&&<section className="rounded-xl border border-border bg-card p-4"><h3 className="font-semibold">Activação da escola</h3><p className="mt-1 text-muted-foreground">Cria o pedido de activação. O provisionamento continua manual.</p><button type="button" className={primary+" mt-3"} disabled={busy||dirty||!ready||lead.etapa!=="ganho"||!["aceite_comercial","aguardando_contrato_klasse"].includes(lead.commercial_status)} onClick={()=>void post("convert",{},()=>{setTab("ficha");})}>Iniciar activação<ArrowRight className="h-4 w-4"/></button></section>}
   </form>}
   {tab==="propostas"&&<section className="space-y-4 text-sm">
    {ready&&<a className={secondary} href={`/crm/proposta/preview?id=${lead.id}`} target="_blank" rel="noopener noreferrer"><FileText className="h-4 w-4"/>Pré-visualizar proposta / PDF</a>}
    {proposals.length>0&&<section className="space-y-2"><h3 className="font-semibold text-klasse-green">Histórico de propostas</h3>{proposals.map(v=><article key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="font-medium">{v.snapshot.plano_estimado??"Proposta"} · {v.snapshot.mensalidade_kz?.toLocaleString("pt-AO")??"—"} Kz/mês</p><p className="text-xs text-muted-foreground">{new Date(v.created_at).toLocaleString("pt-AO")} · {v.snapshot.status?commercialStatusLabel(v.snapshot.status):"Revisão"}</p>{v.snapshot.proposal_file_name&&<p className="break-all text-xs">{v.snapshot.proposal_file_name}</p>}</div>{v.has_attachment&&<button type="button" className={secondary} disabled={busy} onClick={async()=>{try{const r=await fetch(endpoint+"/proposal?version="+encodeURIComponent(v.id),{cache:"no-store"});const p=await r.json();if(!r.ok)throw Error(p.error);window.location.assign(p.url);}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir.");}}}><Download size={16}/>Descarregar</button>}</article>)}</section>}
    {!ready&&<p className="text-muted-foreground">Preencha e guarde as condições comerciais para gerar a proposta.</p>}
    {lead.proposal_file_name&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3"><span className="break-all">{lead.proposal_file_name}</span><button className={secondary} disabled={busy} onClick={async()=>{try{const r=await fetch(endpoint+"/proposal",{cache:"no-store"});const p=await r.json();if(!r.ok)throw new Error(p.error);window.location.assign(p.url);}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir a proposta.");}}}><Download className="h-4 w-4"/>Descarregar</button></div>}
    {!readonly&&<form onSubmit={e=>{e.preventDefault();if(!file)return;const form=new FormData();form.append("file",file);if(lead.updated_at)form.append("updated_at",lead.updated_at);void run(endpoint+"/proposal",{method:"POST",body:form},()=>setFile(null));}} className="space-y-3"><label className="block">Anexar proposta assinada ou documento comercial (até 4 MB)<input className={field} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={e=>setFile(e.target.files?.[0]??null)} required disabled={busy}/></label><button className={primary} disabled={busy||!file}><Plus className="h-4 w-4"/>Anexar proposta</button></form>}
   </section>}
   {tab==="historico"&&<section className="space-y-4 text-sm">
     {!lead.archived_at&&<form onSubmit={e=>{e.preventDefault();void post("note",{notes:note},()=>setNote(""));}} className="space-y-2"><label>Registar contacto ou interacção<textarea className={field} value={note} onChange={e=>setNote(e.target.value)} maxLength={4000} required disabled={busy}/></label><button className={primary} disabled={busy||!note.trim()}><Plus className="h-4 w-4"/>Registar</button></form>}
     <h3 className="font-semibold text-klasse-green">Últimas interacções</h3>
     {!history.length&&<p className="text-muted-foreground">Sem interacções registadas.</p>}
     {history.map(h=><article key={h.id} className="rounded-xl border border-border bg-card p-3"><div className="flex flex-wrap justify-between gap-2"><strong>{labels[h.acao]||"Actividade comercial"}</strong><span className="text-xs text-muted-foreground">{h.created_at?new Date(h.created_at).toLocaleString("pt-AO"):""}</span></div><p className="text-xs text-muted-foreground">{h.actor}</p>{h.notes&&<p className="mt-2 whitespace-pre-wrap break-words">{h.notes}</p>}{h.file_name&&<p className="mt-2 break-all">{h.file_name}</p>}{h.stage&&<p>{commercialStatusLabel(h.stage)}</p>}{h.commercial_status&&<p>{proposalStatuses[h.commercial_status as keyof typeof proposalStatuses]||"Condições actualizadas"}</p>}</article>)}
   </section>}
   {tab==="mensagens"&&onboarding&&<SchoolMessages key={onboarding.id} id={onboarding.id}/>}
  </>}
 </ModalShell>;
}

"use client";

import {useCrmReadRequest} from "./useCrmReadRequest";
import { useCallback,useEffect,useLayoutEffect,useRef,useState,type FormEvent } from "react";
import { FileText,Download,ArrowRight,Save,Plus } from "lucide-react";
import CommercialPayments,{type CommercialPayment} from "./CommercialPayments";
import { CommercialImplementation } from "./CommercialImplementation";
import SchoolIntakeReview from "./SchoolIntakeReview";
import SchoolPortalLinks from "./SchoolPortalLinks";
import CommercialDocuments from "./CommercialDocuments";
import { angolaDateTimeInput,parseAngolaDateTimeInput,type SchoolImplementation } from "@/lib/crm/school-implementation";
import WhatsappLink from "./WhatsappLink";
import SchoolMessages from "./SchoolMessages";
import CrmEmailHistory from "./CrmEmailHistory";
import LeadRequestSummary from "./LeadRequestSummary";
import type { LeadRequest,RelatedLead } from "@/lib/crm/lead-request";
import { ModalShell } from "@/components/ui/ModalShell";
import { useWorkspaceGuard } from "./workspace-navigation";
import { CRM_PRESET_OPTIONS,crmLevels,proposalStatuses,crmCommercialSchema } from "@/lib/crm/commercial-fiche";
import { commercialStages,commercialStatusLabel } from "@/lib/crm/commercial-labels";

type Contact={nome?:string;email?:string;telefone?:string};
type Lead={
 id:string;nome_escola:string;nome_contacto:string|null;telefone:string|null;email:string|null;segmento:string|null;
 alunos_estimados:number|null;plano_estimado:string|null;trial_days:number|null;taxa_ativacao:number|null;taxa_ativacao_original?:number|null;mensalidade_kz:number|null;
 commercial_status:string;etapa:string;motivo_perda:string|null;curriculum_preset:string|null;niveis_ensino:string[]|null;
 contacto_secretaria:Contact|null;contacto_financeiro:Contact|null;contacto_pedagogico:Contact|null;
 proposal_file_name:string|null;onboarding_request_id:string|null;updated_at:string|null;archived_at:string|null;proxima_acao:string|null;proxima_acao_data:string|null;internal_owner_id:string|null;
};
type Proposal={id:string;source:string;created_at:string;has_attachment:boolean;snapshot:{status?:string;plano_estimado?:string;mensalidade_kz?:number|null;taxa_ativacao?:number|null;proposal_file_name?:string|null}};
type Owner={user_id:string;nome:string;ativo:boolean};
type Event={id:number;created_at:string|null;acao:string;actor:string;notes:string|null;file_name:string|null;stage:string|null;commercial_status:string|null};
const labels:Record<string,string>={CRM_LEAD_INTAKE_PREPARED:"Portal de acompanhamento criado",CRM_COMMERCIAL_PAYMENT_CONFIRMED:"Pagamento comercial confirmado",CRM_COMMERCIAL_PAYMENT_VOIDED:"Registo de pagamento anulado",CRM_LEAD_FOLLOW_UP_UPDATED:"Acompanhamento actualizado",CRM_ONBOARDING_STEP_COMPLETED:"Etapa concluída",CRM_ONBOARDING_STEP_REOPENED:"Etapa reaberta",CRM_LEAD_ARCHIVED:"Lead arquivado",CRM_LEAD_RESTORED:"Lead restaurado",CRM_INTERNAL_INTERACTION:"Interacção registada",CRM_LEAD_COMMERCIAL_UPDATED:"Condições comerciais actualizadas",CRM_LEAD_PROPOSAL_UPLOADED:"Proposta anexada",CRM_LEAD_CONVERTED_TO_ONBOARDING:"Activação iniciada",CRM_LEAD_STAGE_MOVE:"Etapa alterada",CRM_LEAD_CREATED:"Oportunidade criada",CRM_INTERNAL_INSERT:"Oportunidade registada",CRM_INTERNAL_UPDATE:"Acompanhamento actualizado",CRM_INTERNAL_STAFF_EDIT:"Acompanhamento actualizado",CRM_INTERNAL_STAFF_CREATE:"Oportunidade registada"};
const field="block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const contactRoles=[["contacto_secretaria","Secretaria"],["contacto_financeiro","Financeiro"],["contacto_pedagogico","Pedagógico"]] as const;
function ActivationFeeField({value,original,paid}:{value:number|null;original:number|null;paid:boolean}){
 const [waived,setWaived]=useState(original!==null);
 const [amount,setAmount]=useState(String(original??value??""));
 useEffect(()=>{setWaived(original!==null);setAmount(String(original??value??""));},[value,original]);
 const validOriginal=Number.isInteger(Number(amount))&&Number(amount)>0&&Number(amount)<=100000000;
 return <div className="space-y-2"><label className="block space-y-1">Taxa de activação (Kz)<input className={field} type="number" min={0} max={100000000} step={1} required disabled={waived} value={waived?"0":amount} onChange={e=>setAmount(e.target.value)}/></label><input type="hidden" name="taxa_ativacao" value={waived?"0":amount}/><input type="hidden" name="taxa_ativacao_original" value={waived?amount:""}/><label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-klasse-green" checked={waived} disabled={!waived&&(!validOriginal||paid)} onChange={e=>setWaived(e.target.checked)}/>Isentar taxa de activação</label>{waived&&<p className="text-xs text-muted-foreground">Valor original: {Number(amount).toLocaleString("pt-AO")} Kz</p>}{paid&&!waived&&<p className="text-xs text-muted-foreground">Já existe um pagamento de activação confirmado.</p>}</div>;
}
function TrialField({value}:{value:number|null}){
 const [enabled,setEnabled]=useState((value??0)>0);
 const [days,setDays]=useState(String(value&&value>0?value:15));
 useEffect(()=>{setEnabled((value??0)>0);setDays(String(value&&value>0?value:15));},[value]);
 return <div className="space-y-2"><label className="block space-y-1">Conceder período de teste?<select className={field} value={enabled?"sim":"nao"} onChange={e=>setEnabled(e.target.value==="sim")}><option value="nao">Não</option><option value="sim">Sim</option></select></label>{enabled?<label className="block space-y-1">Dias de teste<input name="trial_days" className={field} type="number" min={1} max={30} step={1} required value={days} onChange={e=>setDays(e.target.value)}/></label>:<input type="hidden" name="trial_days" value="0"/>}</div>;
}
function MonthlyField({value,payments,onDirty}:{value:number|null;payments:CommercialPayment[];onDirty:()=>void}){
 const [amount,setAmount]=useState(value===null?"":String(value));
 useEffect(()=>setAmount(value===null?"":String(value)),[value]);
 const candidates=payments.filter(p=>p.kind==="mensalidade"&&!p.voided_at&&p.amount_kz>0);
 return <div className="space-y-2"><label className="block space-y-1">Mensalidade (Kz)<input name="mensalidade_kz" className={field} type="number" min={0} max={100000000} step={1} value={amount} onChange={e=>setAmount(e.target.value)}/></label>{(value===null||value===0)&&candidates.length>0&&<label className="block space-y-1 text-xs text-muted-foreground">Usar pagamento como mensalidade acordada<select className={field} value="" onChange={e=>{const p=candidates.find(item=>item.id===e.target.value);if(p&&window.confirm("Confirma que este pagamento corresponde a uma mensalidade integral acordada, e não a um pagamento parcial ou adiantamento?")){setAmount(String(p.amount_kz));onDirty();}}}><option value="">Seleccionar pagamento</option>{candidates.map(p=><option key={p.id} value={p.id}>{Number(p.amount_kz).toLocaleString("pt-AO")} Kz · {p.paid_on} · {p.reference}</option>)}</select></label>}</div>;
}
export default function CommercialLeadFiche({id,onClose,onChanged,owners,initialTab="ficha",pendingDocuments=0,unreadMessages=0}:{id:string;onClose:()=>void;onChanged:()=>void;owners:Owner[];initialTab?:"ficha"|"documentos"|"mensagens";pendingDocuments?:number;unreadMessages?:number}){
 const [lead,setLead]=useState<Lead|null>(null);
 const [history,setHistory]=useState<Event[]>([]);
 const [payments,setPayments]=useState<CommercialPayment[]>([]);
 const [proposals,setProposals]=useState<Proposal[]>([]);
 const [implementation,setImplementation]=useState<SchoolImplementation|null>(null);
 const [implementationUnavailable,setImplementationUnavailable]=useState(false);
 const [origin,setOrigin]=useState<{request:LeadRequest|null;related:RelatedLead[];unavailable:boolean}>({request:null,related:[],unavailable:false});
 const [followUp,setFollowUp]=useState(false);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [dirty,setDirty]=useState(false);
 const [error,setError]=useState("");
 const [note,setNote]=useState("");
 const [file,setFile]=useState<File|null>(null);
 const [tab,setTab]=useState<"ficha"|"propostas"|"historico"|"mensagens"|"implementacao"|"pagamentos"|"documentos">(initialTab);
 const [documentBusy,setDocumentBusy]=useState(false),[documentDirty,setDocumentDirty]=useState(false);
 const lock=useRef(false);
 const activeRead=useCrmReadRequest();
 const ficheForm=useRef<HTMLFormElement>(null);
 const [refreshRequired,setRefreshRequired]=useState(false);
 const hasDraft=useRef(false);
 hasDraft.current=dirty||followUp||!!file||!!note.trim();
 useWorkspaceGuard("commercial-fiche",busy||documentBusy,dirty||documentDirty||followUp||!!file||!!note.trim());
 const endpoint=`/api/super-admin/crm/leads/${encodeURIComponent(id)}`;
 const load=useCallback(async(silent=false,committed=false)=>{
   if(silent&&!committed&&(hasDraft.current||lock.current))return false;
   activeRead.current?.abort();
   const controller=new AbortController();activeRead.current=controller;
   const current=()=>!controller.signal.aborted&&activeRead.current===controller;
   if(!silent)setLoading(true);
   try{
    const r=await fetch(endpoint,{cache:"no-store",signal:controller.signal});const p=await r.json();
    if(!current())return false;
    if(!r.ok){if(!silent||r.status===401||r.status===403||r.status===404)setLead(null);setError(p.error||"Não foi possível carregar.");return false;}
    if(silent&&!committed&&(hasDraft.current||lock.current))return false;
    if(p.lead?.id!==id){setError("Não foi possível confirmar os dados actuais da ficha.");return false;}
    setError("");setLead(p.lead);setHistory(p.history);setPayments(p.payments??[]);setProposals(p.proposals??[]);setImplementation(p.implementation??null);setOrigin({request:p.leadRequest??null,related:p.relatedLeads??[],unavailable:p.leadRequestUnavailable===true});setImplementationUnavailable(p.implementationUnavailable===true);setDirty(false);setRefreshRequired(false);
    return true;
   }catch{if(current()){if(!silent)setLead(null);setError("Não foi possível carregar a ficha.");}return false;}
   finally{if(current()&&!silent)setLoading(false);}
 },[endpoint,id,activeRead]);
 useEffect(()=>{void load();return()=>activeRead.current?.abort();},[load,activeRead]);
 // Reconcile uncontrolled fields to the confirmed snapshot without replacing their DOM.
 useLayoutEffect(()=>{
  const form=ficheForm.current;
  if(!form||!lead)return;
  form.reset();
  for(const node of Array.from(form.querySelectorAll<HTMLSelectElement>("select[name]"))){
   if(!Object.prototype.hasOwnProperty.call(lead,node.name))continue;
   const value=lead[node.name as keyof Lead];
   if(typeof value==="string"||value==null)node.value=typeof value==="string"?value:"";
  }
 },[lead]);
 const [confirmingSnapshot,setConfirmingSnapshot]=useState(false);
 const confirmGate=useRef(false);
 async function confirmSnapshot(){
  if(confirmGate.current)return;
  confirmGate.current=true;setConfirmingSnapshot(true);
  try{if(!await load(true,true)){setRefreshRequired(true);setError("Operação guardada. Actualize a ficha para confirmar os dados antes de continuar.");}}finally{confirmGate.current=false;setConfirmingSnapshot(false);}
 }
 const committedChange=()=>{onChanged();void confirmSnapshot();};
 const run=async(url:string,options:RequestInit,after?:(p:{id?:string})=>void)=>{
  if(lock.current||confirmGate.current||refreshRequired)return;
  lock.current=true;activeRead.current?.abort();setBusy(true);setError("");
  try{
   const r=await fetch(url,{...options,cache:"no-store"});const p=await r.json();
   if(!r.ok){if(r.status===401||r.status===403)setLead(null);setError(p.error||"Não foi possível concluir.");return;}
   const refreshed=await load(true,true);onChanged();
   if(!refreshed){setRefreshRequired(true);setError("Operação guardada. Actualize a ficha para confirmar os dados antes de continuar.");return;}
   after?.(p);
  }catch{setError("Não foi possível concluir a operação.");}
  finally{lock.current=false;setBusy(false);}
 };
 const post=(action:string,data:unknown,after?:(p:{id?:string})=>void)=>lead&&run(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,updated_at:lead.updated_at,data})},after);
 function saveFollowUp(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const fields = new FormData(e.currentTarget);
  const action = String(fields.get("proxima_acao") ?? "").trim();
  const localDate = String(fields.get("proxima_acao_data") ?? "");
  const currentDate = lead?.proxima_acao_data ?? null;
  const date = localDate === angolaDateTimeInput(currentDate) ? currentDate : parseAngolaDateTimeInput(localDate);
  if (date === undefined || (!action && date)) {
    setError("Confere o próximo passo e a data.");
    return;
  }
  void post("follow_up", { proxima_acao: action, proxima_acao_data: date, internal_owner_id: String(fields.get("owner")??"")||null }, () => setFollowUp(false));
 }
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget);
  const val=(key:string)=>String(f.get(key)??"");
  const number=(key:string)=>val(key).trim()===""?NaN:Number(val(key));
  const contacts=Object.fromEntries(contactRoles.map(([key])=>{const value={nome:val(key+"_nome"),email:val(key+"_email"),telefone:val(key+"_telefone")};return [key,Object.values(value).some(Boolean)?value:null];}));
  const result=crmCommercialSchema.safeParse({nome_escola:val("nome_escola"),nome_contacto:val("nome_contacto"),telefone:val("telefone"),email:val("email"),segmento:val("segmento"),alunos_estimados:number("alunos_estimados"),plano_estimado:val("plano_estimado"),trial_days:number("trial_days"),taxa_ativacao:number("taxa_ativacao"),taxa_ativacao_original:val("taxa_ativacao_original").trim()===""?null:number("taxa_ativacao_original"),mensalidade_kz:val("mensalidade_kz").trim()===""?null:number("mensalidade_kz"),commercial_status:val("commercial_status"),etapa:val("etapa"),motivo_perda:val("motivo_perda"),curriculum_preset:val("curriculum_preset"),niveis_ensino:f.getAll("niveis_ensino"),...contacts});
  if(!result.success){setError(result.error.issues[0]?.message||"Confira os campos.");return;}
  void post("save",result.data);
 }
 const ready=!!lead&&!!lead.plano_estimado&&(lead.alunos_estimados??0)>0&&(lead.mensalidade_kz??0)>0&&lead.taxa_ativacao!==null&&lead.trial_days!==null;
 const converted=!!lead?.onboarding_request_id&&implementation?.crm_intake_only!==true;
 const readonly=converted||!!lead?.archived_at;
 const close=()=>{if(busy||documentBusy||confirmGate.current)return;if((dirty||documentDirty||followUp||file||note.trim())&&!window.confirm("Descartar as alterações não guardadas?"))return;onClose();};
 const input=(name:string,label:string,value:string|number|null,type="text",required=false)=><label className="space-y-1">{label}<input className={field} name={name} type={type} defaultValue={value??""} required={required} {...(type==="number"?{min:0,step:1,max:name==="trial_days"?30:100000000}:{maxLength:255})}/></label>;
 const select=(name:string,label:string,value:string|null,options:Record<string,string>)=><label className="space-y-1">{label}<select className={field} name={name} defaultValue={value??""} required><option value="" disabled>Seleccionar</option>{Object.entries(options).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>;
 return <ModalShell open title={lead?.nome_escola||"Ficha comercial"} onClose={close} size="wide" mobileFullscreen>
  {error&&<p role="alert" className="mb-3 rounded-xl border border-red-300 p-3 text-sm text-red-600">{error}</p>}
  {refreshRequired&&<button type="button" className={secondary} disabled={confirmingSnapshot} onClick={()=>void confirmSnapshot()}>Actualizar ficha</button>}
  {loading?<p role="status">A carregar ficha…</p>:!lead?<button className={secondary} onClick={()=>void load()}>Actualizar</button>:<fieldset className="min-w-0" disabled={refreshRequired||confirmingSnapshot} aria-busy={confirmingSnapshot}>
   <section className="mb-4 space-y-3 rounded-xl border border-border bg-muted/30 p-3 text-sm">
     <div className="flex flex-wrap items-center justify-between gap-3">
       <div className="min-w-0"><p className="text-xs font-medium text-muted-foreground">Próximo passo</p><p className="break-words font-semibold text-foreground">{lead.proxima_acao || "Por definir"}</p>
       <p className="text-muted-foreground">{owners.find(o=>o.user_id===lead.internal_owner_id)?.nome??"Sem responsável"}</p>
       {lead.proxima_acao_data && <p className="text-muted-foreground">{new Date(lead.proxima_acao_data).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" })}</p>}</div>
       {!lead.archived_at && <WhatsappLink phone={lead.telefone}/>}
       {!lead.archived_at && !followUp && <button type="button" disabled={dirty||busy||documentBusy||documentDirty||!!file||!!note.trim()} className={secondary} onClick={() => { setError(""); setFollowUp(true); }}>Editar próximo passo</button>}
     </div>
     {followUp && <form onSubmit={saveFollowUp} className="space-y-2">
       <label className="block space-y-1">Próximo passo<textarea name="proxima_acao" maxLength={255} rows={2} className={field} defaultValue={lead.proxima_acao ?? ""} disabled={busy} /></label>
       <label className="block space-y-1">Data (horário de Angola)<input name="proxima_acao_data" type="datetime-local" className={field} defaultValue={angolaDateTimeInput(lead.proxima_acao_data)} disabled={busy} /></label>
       <label className="block space-y-1">Responsável<select aria-label="Responsável" name="owner" className={field} defaultValue={lead.internal_owner_id??""} disabled={busy}><option value="">Sem responsável</option>{owners.filter(o=>o.ativo||o.user_id===lead.internal_owner_id).map(o=><option key={o.user_id} value={o.user_id}>{o.nome}{o.ativo?"":" (inactivo)"}</option>)}</select></label>
       <div className="flex flex-wrap gap-2">
         <button type="submit" className={primary} disabled={busy}>Guardar próximo passo</button>
         <button type="button" className={secondary} disabled={busy} onClick={() => { setError(""); setFollowUp(false); }}>Cancelar</button>
       </div>
     </form>}
   </section>
   {implementation?.public_url && !lead.archived_at && tab!=="implementacao" && <div className="mb-4"><SchoolPortalLinks url={implementation.public_url}/></div>}
   {!lead.onboarding_request_id&&!lead.archived_at&&lead.etapa!=="perdido"&&<div className="mb-4"><button type="button" className={primary} disabled={busy||dirty||followUp||!!file||!!note.trim()} onClick={()=>void post("prepare_intake",{},()=>setTab("implementacao"))}><Plus size={16}/>Criar portal de acompanhamento</button></div>}
   <nav className="mb-4 flex flex-wrap gap-2" aria-label="Ficha comercial">{([["ficha","Dados e condições"],["propostas","Propostas"],["pagamentos","Pagamentos"],["documentos",pendingDocuments>0?"Documentos ("+pendingDocuments+")":"Documentos"],["implementacao","Implementação"],["historico","Histórico"],["mensagens",unreadMessages>0?"Mensagens ("+unreadMessages+")":"Mensagens"]] as const).filter(([k])=>(k!=="mensagens"||!!implementation)&&(k!=="documentos"||!!lead.onboarding_request_id)).map(([k,v])=><button key={k} className={secondary} aria-pressed={tab===k} disabled={busy||dirty||followUp||documentBusy||documentDirty} onClick={()=>{setError("");setTab(k);}}>{v}</button>)}</nav>
   {lead.archived_at&&<p className="mb-3 text-sm text-muted-foreground">Lead arquivado — restaure na lista para editar.</p>}
   {!followUp&&tab==="ficha"&&<LeadRequestSummary {...origin}/>}
   {!followUp&&tab==="ficha"&&implementation&&<div className="mb-4"><SchoolIntakeReview key={implementation.id} id={implementation.id} expanded disabled={!!lead.archived_at||dirty||busy||!!file||!!note.trim()} onReviewed={committedChange}/></div>}
   {!followUp&&tab==="ficha"&&implementationUnavailable&&<p role="status" className="mb-3 text-sm text-muted-foreground">Não foi possível carregar as informações da escola. <button type="button" className={secondary} disabled={dirty||busy} onClick={()=>void load()}>Actualizar</button></p>}
   {!followUp&&tab==="ficha"&&<form ref={ficheForm} onChange={()=>{hasDraft.current=true;setDirty(true);}} onSubmit={save} className="space-y-5 text-sm">
    <fieldset disabled={busy||readonly} className="grid gap-3 sm:grid-cols-2">
     <legend className="mb-2 font-semibold text-klasse-green">Dados comerciais registados</legend>
     {input("nome_escola","Escola",lead.nome_escola,"text",true)}{input("nome_contacto","Responsável",lead.nome_contacto)}
     {input("telefone","Telefone",lead.telefone,"tel")}{input("email","E-mail",lead.email,"email")}
     {select("segmento","Tipo de escola",lead.segmento??origin.request?.segmento??null,{privada:"Privada",publica:"Pública",comparticipada:"Comparticipada"})}
     {input("alunos_estimados","Alunos estimados",lead.alunos_estimados,"number",true)}
    </fieldset>
    <fieldset disabled={busy||readonly} className="grid gap-3 sm:grid-cols-2">
     <legend className="mb-2 font-semibold text-klasse-green">Condições negociadas</legend>
     {select("plano_estimado","Plano",lead.plano_estimado,{essencial:"Essencial",profissional:"Profissional",premium:"Premium"})}
     <MonthlyField value={lead.mensalidade_kz} payments={payments} onDirty={()=>setDirty(true)}/>
     <ActivationFeeField value={lead.taxa_ativacao} original={lead.taxa_ativacao_original??null} paid={payments.some(p=>p.kind==="activacao"&&!p.voided_at)}/>
     <TrialField value={lead.trial_days}/>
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
    {!readonly&&<section className="rounded-xl border border-border bg-card p-4"><h3 className="font-semibold">Activação da escola</h3><p className="mt-1 text-muted-foreground">Confirma a adesão comercial. A escola é preparada a seguir, em Implementação.</p><button type="button" className={primary+" mt-3"} disabled={busy||dirty||!ready||lead.etapa!=="ganho"||!["aceite_comercial","aguardando_contrato_klasse"].includes(lead.commercial_status)} onClick={()=>void post("convert",{},()=>{setTab("implementacao");})}>Iniciar activação<ArrowRight className="h-4 w-4"/></button></section>}
   </form>}
   {!followUp&&tab==="propostas"&&<section className="space-y-4 text-sm">
    {ready&&<a className={secondary} href={`/crm/proposta/preview?id=${lead.id}`} target="_blank" rel="noopener noreferrer"><FileText className="h-4 w-4"/>Pré-visualizar proposta / PDF</a>}
    {proposals.length>0&&<section className="space-y-2"><h3 className="font-semibold text-klasse-green">Histórico de propostas</h3>{proposals.map(v=><article key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="font-medium">{v.snapshot.plano_estimado??"Proposta"} · {v.snapshot.mensalidade_kz?.toLocaleString("pt-AO")??"—"} Kz/mês</p><p className="text-xs text-muted-foreground">{new Date(v.created_at).toLocaleString("pt-AO")} · {v.snapshot.status?commercialStatusLabel(v.snapshot.status):"Revisão"}</p>{v.snapshot.proposal_file_name&&<p className="break-all text-xs">{v.snapshot.proposal_file_name}</p>}</div>{v.has_attachment&&<button type="button" className={secondary} disabled={busy} onClick={async()=>{try{const r=await fetch(endpoint+"/proposal?version="+encodeURIComponent(v.id),{cache:"no-store"});const p=await r.json();if(!r.ok)throw Error(p.error);window.location.assign(p.url);}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir.");}}}><Download size={16}/>Descarregar</button>}</article>)}</section>}
    {!ready&&<p className="text-muted-foreground">Preencha e guarde as condições comerciais para gerar a proposta.</p>}
    {lead.proposal_file_name&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3"><span className="break-all">{lead.proposal_file_name}</span><button className={secondary} disabled={busy} onClick={async()=>{try{const r=await fetch(endpoint+"/proposal",{cache:"no-store"});const p=await r.json();if(!r.ok)throw new Error(p.error);window.location.assign(p.url);}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir a proposta.");}}}><Download className="h-4 w-4"/>Descarregar</button></div>}
    {!readonly&&<form onSubmit={e=>{e.preventDefault();if(!file)return;const form=new FormData();form.append("file",file);if(lead.updated_at)form.append("updated_at",lead.updated_at);void run(endpoint+"/proposal",{method:"POST",body:form},()=>setFile(null));}} className="space-y-3"><label className="block">Anexar proposta assinada ou documento comercial (até 4 MB)<input className={field} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={e=>setFile(e.target.files?.[0]??null)} required disabled={busy}/></label><button className={primary} disabled={busy||!file}><Plus className="h-4 w-4"/>Anexar proposta</button></form>}
   </section>}
   {!followUp&&tab==="historico"&&<section className="space-y-4 text-sm">
     {!lead.archived_at&&<form onSubmit={e=>{e.preventDefault();void post("note",{notes:note},()=>setNote(""));}} className="space-y-2"><label>Registar contacto ou interacção<textarea className={field} value={note} onChange={e=>setNote(e.target.value)} maxLength={4000} required disabled={busy}/></label><button className={primary} disabled={busy||!note.trim()}><Plus className="h-4 w-4"/>Registar</button></form>}
     <CrmEmailHistory id={lead.id} scope="lead"/>
     <h3 className="font-semibold text-klasse-green">Últimas interacções</h3>
     {!history.length&&<p className="text-muted-foreground">Sem interacções registadas.</p>}
     {history.map(h=><article key={h.id} className="rounded-xl border border-border bg-card p-3"><div className="flex flex-wrap justify-between gap-2"><strong>{labels[h.acao]||"Actividade comercial"}</strong><span className="text-xs text-muted-foreground">{h.created_at?new Date(h.created_at).toLocaleString("pt-AO"):""}</span></div><p className="text-xs text-muted-foreground">{h.actor}</p>{h.notes&&<p className="mt-2 whitespace-pre-wrap break-words">{h.notes}</p>}{h.file_name&&<p className="mt-2 break-all">{h.file_name}</p>}{h.stage&&<p>{commercialStatusLabel(h.stage)}</p>}{h.commercial_status&&<p>{proposalStatuses[h.commercial_status as keyof typeof proposalStatuses]||"Condições actualizadas"}</p>}</article>)}
   </section>}
   {!followUp&&tab==="documentos"&&lead.onboarding_request_id&&<CommercialDocuments key={lead.id+":"+lead.onboarding_request_id} leadId={lead.id} onEditing={setDocumentDirty} onBusy={setDocumentBusy} onChanged={committedChange}/>}
   {!followUp&&tab==="pagamentos"&&<CommercialPayments payments={payments} busy={busy} archived={!!lead.archived_at} post={post}/>}
   {!followUp&&tab==="implementacao"&&<CommercialImplementation leadId={lead.id} value={implementation} unavailable={implementationUnavailable} archived={!!lead.archived_at} onChanged={saved=>{setImplementation(current=>current?{...current,...saved}:current);onChanged();}} onReload={committedChange} onPassiveReload={()=>void load(true)} onViewCommercial={()=>setTab("ficha")} onViewDocuments={()=>setTab("documentos")} onBusy={setDocumentBusy} onEditing={setDocumentDirty}/>}
   {!followUp&&tab==="mensagens"&&implementation&&<SchoolMessages key={implementation.id} id={implementation.id} onRead={onChanged}/>}
  </fieldset>}
 </ModalShell>;
}

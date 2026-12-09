"use client";
import {useEffect,useMemo,useState} from "react";
import {User,ShieldCheck,School,KeyRound,History,Check,Mail} from "lucide-react";
import {ModalShell} from "@/components/ui/ModalShell";
import {Button} from "@/components/ui/Button";
import {AuthorityProfileModal} from "./AuthorityProfileModal";
import {identityStates} from "@/lib/institutional-access/identity-admin";
import {parseGlobalProfileContext,parseProfileHistory,PersonalProfileCommandSchema,type GlobalProfileContext,type ProfileHistory} from "@/lib/institutional-access/super-admin-profile";
import {useConfirm} from "@/components/feedback/FeedbackSystem";
import {useWorkspaceGuard} from "@/components/super-admin/workspace-navigation";

type Tab="profile"|"authority"|"memberships"|"security"|"history";
const sections=[{id:"profile",label:"Perfil",icon:User},{id:"authority",label:"Papéis e acessos",icon:ShieldCheck},{id:"memberships",label:"Vínculos",icon:School},{id:"security",label:"Segurança",icon:KeyRound},{id:"history",label:"Histórico",icon:History}] as const;
const inputClass="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";
const date=(v:string)=>new Intl.DateTimeFormat("pt-AO",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(v));
const historyLabels:Record<string,string>={CREATE:"Perfil criado",UPDATE:"Perfil actualizado",DELETE:"Perfil removido",USUARIO_ATUALIZADO:"Utilizador actualizado",RESET_PASSWORD_FORCADO:"Senha redefinida",RESET_PASSWORD_SOLICITADO:"Recuperação solicitada",IDENTITY_RECOVERY_REQUESTED:"Pedido de recuperação registado",IDENTITY_RECOVERY_ACCEPTED:"Pedido aceite pelo serviço Auth",IDENTITY_RECOVERY_FAILED:"Pedido recusado pelo serviço Auth",IDENTITY_EMAIL_CHANGED:"E-mail de autenticação actualizado"};

export function GlobalProfileEditor({userId,name,initialMember,inline,onClose,onSaved,onLegacyEdit}:{userId:string;name:string;initialMember?:string;inline:boolean;onClose:()=>void;onSaved:(profile:{nome:string;telefone:string|null})=>void;onLegacyEdit?:()=>void}){
 const confirm=useConfirm();
 const [tab,setTab]=useState<Tab>(initialMember?"authority":"profile");
 const [context,setContext]=useState<GlobalProfileContext|null>(null);
 const [memberId,setMemberId]=useState<string|undefined>(initialMember);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState<string|null>(null);
 const [notice,setNotice]=useState<string|null>(null);
 const [busy,setBusy]=useState(false);
 const [draft,setDraft]=useState({nome:"",telefone:""});
 const [history,setHistory]=useState<ProfileHistory|null>(null);
 const [historyStatus,setHistoryStatus]=useState<"idle"|"loading"|"ready"|"error">("idle");
 const dirty=!!context&&(draft.nome!==context.name||draft.telefone!==(context.phone??""));
 useWorkspaceGuard("identity-profile",busy,dirty);
 useEffect(()=>{
  const controller=new AbortController();
  fetch("/api/super-admin/users/list?"+new URLSearchParams({profileContext:userId}),{cache:"no-store",signal:controller.signal}).then(async res=>{
   if(!res.ok)throw Error("Perfil indisponível.");
   const json=await res.json(),parsed=parseGlobalProfileContext(json.profile,userId);
   if(!parsed)throw Error("Perfil indisponível.");
   if(controller.signal.aborted)return;
   setContext(parsed);setDraft({nome:parsed.name,telefone:parsed.phone??""});
   setMemberId(current=>parsed.memberships.some(m=>m.id===current&&m.authority_read)?current:parsed.memberships.find(m=>m.authority_read)?.id);
  }).catch(()=>{if(!controller.signal.aborted)setError("Não foi possível consultar o perfil.")}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return ()=>controller.abort();
 },[userId]);
 useEffect(()=>{
  if(tab!=="history"||historyStatus==="ready")return;
  const controller=new AbortController();
  setHistoryStatus("loading");
  fetch("/api/super-admin/users/list?"+new URLSearchParams({profileHistory:userId}),{cache:"no-store",signal:controller.signal}).then(async res=>{
   if(!res.ok)throw Error("history");
   const json=await res.json(),parsed=parseProfileHistory(json.history,userId);
   if(!parsed)throw Error("history");
   if(!controller.signal.aborted){setHistory(parsed);setHistoryStatus("ready");}
  }).catch(()=>{if(!controller.signal.aborted)setHistoryStatus("error")});
  return ()=>controller.abort();
 },[tab,userId]); // Fetch only when opening this section; no per-row history requests.
 const target=useMemo(()=>{
  const member=context?.memberships.find(m=>m.id===memberId&&m.authority_read);
  return member?{schoolId:member.school_id,memberId:member.id,name:context!.name,portal:"superadmin" as const}:null;
 },[context,memberId]);
 async function save(){
  if(!context||context.formation_link||busy||!dirty)return;
  const parsed=PersonalProfileCommandSchema.safeParse({mode:"profile",userId,updates:{nome:draft.nome,telefone:draft.telefone===(context.phone??"")?context.phone:draft.telefone.trim()||null},expected:{nome:context.name,telefone:context.phone}});
  if(!parsed.success){setError("Verifique o nome e o telefone.");return;}
  setBusy(true);setError(null);setNotice(null);
  try{
   const res=await fetch("/api/super-admin/users/update",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(parsed.data)});
   const json=await res.json();
   if(!res.ok||json.profile?.user_id!==userId||typeof json.profile?.nome!=="string"||!(json.profile.telefone===null||typeof json.profile.telefone==="string"))throw Error(json.error||"Não foi possível guardar.");
   const {nome,telefone}=json.profile;
   setContext(prev=>prev?{...prev,name:nome,phone:telefone}:prev);
   setDraft({nome,telefone:telefone??""});setHistoryStatus("idle");setNotice("Dados pessoais actualizados.");onSaved({nome,telefone});
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}finally{setBusy(false);}
 }
 async function recover(){
  if(!context?.security.auth_present||!context.email||context.formation_link||busy)return;
  setBusy(true);setError(null);setNotice(null);
  try{
   const res=await fetch("/api/super-admin/users/reset-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId,mode:"identity_recovery"})});
   const json=await res.json();
   if(!res.ok||json.ok!==true)throw Error(json.error||"Não foi possível solicitar a recuperação.");
   setNotice("Pedido de recuperação enviado ao serviço de autenticação.");setHistoryStatus("idle");
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível solicitar a recuperação.");}finally{setBusy(false);}
 }
 const close=async()=>{if(busy)return;if(!dirty||await confirm({title:"Descartar alterações",message:"As alterações não guardadas serão perdidas.",confirmLabel:"Descartar",variant:"danger"}))onClose()};
 const selector=context&&<label className="block text-sm font-medium">Instituição<select className={inputClass+" mt-1"} value={memberId??""} onChange={e=>setMemberId(e.target.value||undefined)}><option value="">Seleccionar vínculo</option>{context.memberships.filter(m=>m.authority_read).map(m=><option key={m.id} value={m.id}>{m.school_name}</option>)}</select></label>;
 const content=<div className="space-y-4">
  <nav aria-label="Secções da gestão do utilizador" className="flex flex-wrap gap-2 border-b border-border pb-3">{sections.map(({id,label,icon:Icon})=><Button key={id} size="sm" variant={tab===id?"default":"outline"} disabled={busy} aria-pressed={tab===id} onClick={()=>{setTab(id);setNotice(null);setError(null);}}><Icon/>{label}</Button>)}</nav>
  {error&&<p role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm">{error}</p>}
  {notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
  {loading?<p role="status" className="text-sm text-muted-foreground">A carregar perfil…</p>:!context?<p className="text-sm text-muted-foreground">Perfil indisponível.</p>:<>
   {tab==="profile"&&<form className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
    <label className="block text-sm font-medium">Nome completo<input className={inputClass+" mt-1"} required maxLength={200} value={draft.nome} disabled={busy||context.formation_link} onChange={e=>setDraft(d=>({...d,nome:e.target.value}))}/></label>
    <label className="block text-sm font-medium">E-mail de contacto<input className={inputClass+" mt-1"} readOnly value={context.email??""}/><span className="mt-1 block text-xs text-muted-foreground">Alteração do e-mail indisponível neste editor até à reconciliação com a conta de autenticação.</span></label>
    <label className="block text-sm font-medium">Telefone<input className={inputClass+" mt-1"} type="tel" maxLength={40} value={draft.telefone} disabled={busy||context.formation_link} onChange={e=>setDraft(d=>({...d,telefone:e.target.value}))}/></label>
    {context.formation_link?<p className="text-sm text-muted-foreground">Identidade vinculada à Formação. Utilize o fluxo existente.</p>:<Button type="submit" tone="gold" disabled={!dirty||busy}><Check/>{busy?"A guardar…":"Guardar perfil"}</Button>}
   </form>}
   {tab==="authority"&&<div className="space-y-4">{selector}<AuthorityProfileModal target={target} onClose={()=>{}} section="authority"/>{!target&&<p className="text-sm text-muted-foreground">Nenhum vínculo com consulta de autoridade habilitada.</p>}<p className="text-sm text-muted-foreground">Atribuição e revogação pelo Super Admin aguardam a homologação da delegação e do escritor canónico.</p>{!context.formation_link&&!context.managed&&context.memberships.length<=1&&onLegacyEdit&&<Button variant="outline" disabled={dirty||busy} onClick={onLegacyEdit}>Editar papel legado</Button>}</div>}
   {tab==="memberships"&&<div className="space-y-2">{context.memberships.length?context.memberships.map(m=><article key={m.id} className="rounded-xl border border-border p-3"><h3 className="font-semibold text-sm">{m.school_name}</h3><p className="text-xs text-muted-foreground">{identityStates[m.state]}</p>{m.authority_read?<Button variant="outline" size="sm" className="mt-2" onClick={()=>{setMemberId(m.id);setTab("authority")}}><ShieldCheck/>Consultar autoridade</Button>:<p className="mt-1 text-xs text-muted-foreground">Consulta de autoridade ainda indisponível.</p>}</article>):<p className="text-sm text-muted-foreground">Sem vínculos K12.</p>}<p className="text-sm text-muted-foreground">As alterações de pertença continuam separadas da edição do perfil.</p></div>}
   {tab==="security"&&<div className="space-y-3"><div className="rounded-xl border border-border p-3"><h3 className="font-medium text-sm">Conta de autenticação</h3><p className="mt-1 text-sm">{!context.security.auth_present?"Não disponível":context.security.blocked_until?"Bloqueada até "+date(context.security.blocked_until):"Sem bloqueio global"}</p></div><div className="rounded-xl border border-border p-3"><h3 className="font-medium text-sm">Sessões registadas não expiradas</h3><p className="mt-1 text-xl font-semibold tabular-nums">{context.security.sessions}</p><p className="text-xs text-muted-foreground">Não representa utilizadores online.</p></div><Button variant="outline" disabled={busy||!context.security.auth_present||!context.email||context.formation_link} onClick={()=>void recover()}><Mail/>Enviar link de recuperação</Button><p className="text-sm text-muted-foreground">Revogação global de sessões e bloqueio da identidade aguardam homologação do fluxo de segurança.</p></div>}
   {tab==="history"&&<div className="space-y-4"><h3 className="font-semibold text-sm">Actividade administrativa</h3>{historyStatus==="loading"?<p role="status" className="text-sm">A carregar histórico…</p>:historyStatus==="error"?<p role="alert" className="text-sm">Histórico indisponível.</p>:history?.events.length?history.events.map((e,i)=><article key={i} className="rounded-xl border border-border p-3"><p className="text-sm font-medium">{historyLabels[e.action]}</p><p className="text-xs text-muted-foreground">{date(e.at)}</p></article>):<p className="text-sm text-muted-foreground">Sem eventos administrativos registados.</p>}<h3 className="font-semibold text-sm">Histórico de autoridade</h3>{selector}<AuthorityProfileModal target={target} onClose={()=>{}} section="history"/></div>}
  </>}
 </div>;
 return inline?<section className="space-y-4"><div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold text-klasse-green">{context?.name??name}</h2><Button variant="outline" disabled={busy} onClick={close}>Voltar</Button></div>{content}</section>:<ModalShell open title={context?.name??name} size="wide" mobileFullscreen onClose={close} footer={<Button variant="outline" disabled={busy} onClick={close}>Fechar</Button>}>{content}</ModalShell>;
}

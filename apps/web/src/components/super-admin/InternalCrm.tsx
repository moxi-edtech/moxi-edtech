"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Pencil, UsersRound, ChevronLeft, ChevronRight, RefreshCw, LayoutGrid, List, Clock, Eye, Trash2, ArchiveRestore, Archive, Inbox } from "lucide-react";
import {useCrmVisibleRefresh} from "./useCrmVisibleRefresh";
import type {IntakeSummary} from "@/lib/crm/intake-summary";
import SchoolPortalLinks from "./SchoolPortalLinks";
import { angolaDateTimeInput,parseAngolaDateTimeInput } from "@/lib/crm/school-implementation";
import { SCHOOL_APPLICATION_URL } from "@/lib/crm/school-links";
import WhatsappLink from "./WhatsappLink";
import LeadStageControl from "./LeadStageControl";
import LeadFiltersBar from "./LeadFiltersBar";
import { originText,qualificationText,type LeadFilters,type LeadQualification } from "@/lib/crm/lead-filters";
import CommercialLeadFiche from "./CommercialLeadFiche";
import CommercialPipeline from "@/components/crm/CommercialPipeline";
import { ModalShell } from "@/components/ui/ModalShell";
import { useWorkspaceGuard, useSuperAdminWorkspace, WorkspaceLink } from "./workspace-navigation";

import { commercialStages as stages, commercialStatusLabel } from "@/lib/crm/commercial-labels";
const areas = { comercial: "Comercial", implementacao: "Implementação", suporte: "Suporte", financeiro: "Financeiro", tecnologia: "Tecnologia" } as const;
type Member = { user_id: string; nome: string; area: keyof typeof areas; ativo: boolean };
type Lead = LeadQualification & { id: string; nome_escola: string; nome_contacto: string | null; telefone: string | null; etapa: keyof typeof stages; motivo_perda: string | null; proxima_acao: string | null; proxima_acao_data: string | null; internal_owner_id: string | null; onboarding_request_id: string | null; converted_at: string | null; updated_at: string | null; archived_at?: string | null; intake_summary?:IntakeSummary|null; pending_documents?:number; unread_messages?:number };
type Payload = { intakeUnavailable?:boolean; documentsUnavailable?:boolean; messagesUnavailable?:boolean; leads: Lead[]; members: Member[]; total: number; access: {area:string;manageTeam:boolean;editLeads:boolean;userId:string} };
type Modal = { kind: "new" | "member" } | { kind: "edit"; lead: Lead } | {kind:"member-area";member:Member} | {kind:"archive";lead:Lead};
const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm disabled:opacity-50";
const endpoint = "/api/super-admin/crm/operations";

export default function InternalCrm() {
  const [tab, setTab] = useState<"leads" | "team">("leads");
  const [view, setView] = useState<"kanban" | "lista">("kanban");
  const [page, setPage] = useState(0);
  const [archived,setArchived]=useState(false);
  const [filters,setFilters]=useState<LeadFilters>({});
  const filtered=Object.values(filters).some(Boolean);
  const [data, setData] = useState<Payload | null>(null);
  const [ficheId,setFicheId]=useState<string|null>(null);
  const [ficheInitialTab,setFicheInitialTab]=useState<"ficha"|"documentos"|"mensagens">("ficha");
  const openFiche=(id:string,initial:"ficha"|"documentos"|"mensagens"="ficha")=>{setFicheInitialTab(initial);setFicheId(id);};
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const workspace = useSuperAdminWorkspace();
  useWorkspaceGuard("internal-crm", busy, !!modal);

  const requestVersion = useRef(0);
  const root=useRef<HTMLElement>(null);
  const refreshController=useRef<AbortController|null>(null);
  const load = useCallback(async (signal?: AbortSignal, silent = false) => {
    const version = ++requestVersion.current;
    const current = () => !signal?.aborted && version === requestVersion.current;
    if (!silent) setLoading(true);
    setError("");
    try {
      const res = await fetch(endpoint + "?" + new URLSearchParams({page:String(page),archived:String(archived),...Object.fromEntries(Object.entries(filters).filter(([,v])=>v))}), { cache: "no-store", signal });
      const payload = await res.json();
      if (!res.ok) { if (current()) { if(!silent||res.status===401||res.status===403){setData(null);setModal(null);} setError(payload.error ?? "Não foi possível carregar. Tente novamente."); } return; }
      if (current()) setData(payload);
    } catch { if (current()) { if(!silent){setData(null);setModal(null);} setError("Não foi possível carregar. Tente novamente."); } }
    finally { if (current()) setLoading(false); }
  }, [page,archived,filters]);
  useEffect(() => { const ctrl = new AbortController(); void load(ctrl.signal); return () => ctrl.abort(); }, [load]);
  useEffect(()=>()=>refreshController.current?.abort(),[load]);
  useCrmVisibleRefresh(root,()=>{
    if(!data||busy||modal||loading||tab!=="leads")return;
    // A later visibility event may observe newer messages than an outstanding GET.
    // Supersede that request, rather than silently losing the refresh.
    refreshController.current?.abort();
    const ctrl=new AbortController();
    refreshController.current=ctrl;
    void load(ctrl.signal,true).finally(()=>{if(refreshController.current===ctrl)refreshController.current=null;});
  }, data?.access.manageTeam?30_000:60_000);

  async function execute(body: Record<string, unknown>, fromModal: boolean) {
    if (busy) return;
    ++requestVersion.current;
    setBusy(true); setError(""); setFormError("");
    try {
      const res = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await res.json();
      if (!res.ok) { if (res.status === 401 || res.status === 403) { setData(null); setModal(null); setError(payload.error ?? "Não tem acesso à equipa."); } else (fromModal ? setFormError : setError)(payload.error ?? "Não foi possível guardar. Tente novamente."); return; }
      setModal(null); workspace?.markChanged(); if(body.action==="create"&&payload.id&&data?.access.manageTeam){setArchived(false);setFilters({});setPage(0);setFicheId(payload.id);} if(body.action==="archive"&&data?.leads.length===1&&page>0){setPage(p=>p-1);} else await load();
    } catch { (fromModal ? setFormError : setError)("Não foi possível guardar. Tente novamente."); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal) return;
    const form = new FormData(event.currentTarget);
    const val = (key: string) => String(form.get(key) ?? "");
    if (modal.kind === "member") void execute({ action: "member", email: val("email"), area: val("area") }, true);
    else if (modal.kind === "member-area") void execute({action:"member_area",user_id:modal.member.user_id,area:val("area")},true);
    else if (modal.kind === "archive") void execute({action:"archive",id:modal.lead.id,updated_at:modal.lead.updated_at,archive:!modal.lead.archived_at},true);
    else if (modal.kind === "new") void execute({ action: "create", nome_escola: val("nome_escola"), nome_contacto: val("nome_contacto"), telefone: val("telefone"), internal_owner_id: data?.access.manageTeam ? val("owner") || null : data?.access.userId ?? null }, true);
    else if (modal.kind === "edit" && parseAngolaDateTimeInput(val("date"))===undefined) setFormError("Confira o prazo.");
    else if (modal.kind === "edit") void execute({ action: data?.access.manageTeam&&(modal.lead.converted_at||modal.lead.etapa==="ganho")?"followup":"edit", id: modal.lead.id, updated_at: modal.lead.updated_at, etapa: val("etapa"), motivo_perda: val("motivo_perda"), proxima_acao: val("proxima_acao"), proxima_acao_data: val("date") ? (parseAngolaDateTimeInput(val("date"))??null) : null, internal_owner_id: data?.access.manageTeam ? val("owner") || null : data?.access.userId ?? null }, true);
  }
  function open(next: Modal) { setFormError(""); setModal(next); }
  const lead = modal?.kind === "edit" ? modal.lead : null;
  const owners = data?.members ?? [];
  const manageTeam = data?.access.manageTeam === true;
  const canEdit = data?.access.editLeads === true;
  const canViewSchools = !data || manageTeam || ["comercial","implementacao"].includes(data.access.area);
  const ownerName = (id: string | null) => owners.find(m => m.user_id === id)?.nome ?? "Sem responsável";
  const moveStage = (l: Lead, etapa: Lead["etapa"]) => {
    if (etapa === l.etapa) return;
    // O motivo é obrigatório quando a escola não avança.
    if (etapa === "perdido") { open({ kind: "edit", lead: { ...l, etapa } }); return; }
    void execute({ action: "edit", id: l.id, updated_at: l.updated_at, internal_owner_id: l.internal_owner_id, etapa, motivo_perda: "", proxima_acao: l.proxima_acao ?? "", proxima_acao_data: l.proxima_acao_data }, false);
  };
  const stageControl = (l: Lead) => canEdit && !l.archived_at && !l.converted_at && l.etapa !== "ganho" && <LeadStageControl school={l.nome_escola} stage={l.etapa} disabled={busy} onMove={etapa => moveStage(l, etapa)}/>;
  const leadAction = (l: Lead) => <div className="flex flex-wrap gap-2">
    {!l.archived_at && <WhatsappLink phone={l.telefone}/>}
    {manageTeam ? <><button className={secondary} onClick={()=>openFiche(l.id)}><Eye size={16}/>Abrir ficha</button><button className={secondary+(l.archived_at?"":" text-red-600")} disabled={busy} onClick={()=>open({kind:"archive",lead:l})}>{l.archived_at?<ArchiveRestore size={16}/>:<Trash2 size={16}/>} {l.archived_at?"Restaurar":"Apagar lead"}</button></> : l.converted_at||l.etapa==="ganho"?<span>Em activação</span>:canEdit?<button className={secondary} onClick={()=>open({kind:"edit",lead:l})}><Pencil size={16}/>Editar</button>:<span>Consulta</span>}
  </div>;
  const qualification=(l:Lead)=><>{[qualificationText(l),originText(l)].filter(Boolean).map(text=><p key={text} className="break-words text-xs font-normal text-muted-foreground">{text}</p>)}</>;
  const intakeBadge=(l:Lead)=>l.intake_summary?.pending?<span className="inline-flex w-fit items-center gap-1 rounded-full border border-klasse-gold/40 bg-klasse-gold/10 px-2 py-1 text-xs font-semibold text-foreground"><Inbox size={14}/>{l.intake_summary.pending===1?"Nova informação":l.intake_summary.pending+" novas informações"} · Por validar</span>:null;
  const documentBadge=(l:Lead)=>!!l.pending_documents&&manageTeam?<button type="button" className="inline-flex w-fit items-center gap-1 rounded-full border border-klasse-gold/40 bg-klasse-gold/10 px-2 py-1 text-xs font-semibold text-foreground" onClick={()=>openFiche(l.id,"documentos")}><Inbox size={14}/>{l.pending_documents===1?"Novo documento":l.pending_documents+" novos documentos"} · Por validar</button>:null;
  const messageBadge=(l:Lead)=>!!l.unread_messages&&manageTeam?<button type="button" className="inline-flex w-fit items-center gap-1 rounded-full border border-klasse-gold/40 bg-klasse-gold/10 px-2 py-1 text-xs font-semibold text-foreground" onClick={()=>openFiche(l.id,"mensagens")}><Inbox size={14}/>{l.unread_messages===1?"1 mensagem não lida":l.unread_messages+" mensagens não lidas"}</button>:null;
  return <section ref={root} className="min-w-0 space-y-4 text-sm">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-klasse-green">CRM</h1><p className="text-muted-foreground">{manageTeam ? "Acompanhe as escolas interessadas e organize a sua equipa." : "Acompanhe as escolas sob a sua responsabilidade."}</p></div>
      {(canEdit || manageTeam) && <button className={primary} onClick={() => open({ kind: tab === "team" ? "member" : "new" })} disabled={busy}><Plus className="h-4 w-4" />{tab === "team" ? "Adicionar colaborador" : "Nova escola interessada"}</button>}
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="Gestão comercial">
      <button className={secondary} aria-pressed={tab === "leads"} onClick={() => {setTab("leads");if(tab!=="leads")void load(undefined,true);}}>{manageTeam ? "Escolas interessadas" : "Minhas escolas"}</button>
      {manageTeam && <><button className={secondary} aria-pressed={tab === "team"} onClick={() => setTab("team")}><UsersRound className="h-4 w-4" />Minha equipa</button>
      <WorkspaceLink className={secondary} href="/super-admin/onboarding">Activação de escolas</WorkspaceLink>
      <WorkspaceLink className={secondary} href="/super-admin/analise/comercial">Resultados</WorkspaceLink>
      <WorkspaceLink className={secondary} href="/super-admin/parceiros">Parceiros</WorkspaceLink>
      <WorkspaceLink className={secondary} href="/super-admin/comissoes">Comissões</WorkspaceLink></>}
    </nav>
    {manageTeam&&tab==="leads"&&<SchoolPortalLinks url={SCHOOL_APPLICATION_URL} label="candidatura"/>}
    {error && <div role="alert" className="rounded-xl border border-red-300 p-3 text-red-600">{error} <button onClick={() => void load()} className={secondary}><RefreshCw className="h-4 w-4" />Actualizar</button></div>}
    {data?.intakeUnavailable&&<p role="status" className="text-sm text-muted-foreground">Não foi possível actualizar o estado das informações recebidas.</p>}
    {data?.messagesUnavailable&&<p role="status" className="text-sm text-muted-foreground">Não foi possível actualizar o estado das mensagens.</p>}
    {data?.documentsUnavailable&&<p role="status" className="text-sm text-muted-foreground">Não foi possível actualizar o estado dos documentos recebidos.</p>}
    {data&&tab==="leads"&&canViewSchools&&<LeadFiltersBar value={filters} onChange={next=>{setPage(0);setFilters(next);}}/>}
    {filtered&&!loading&&tab==="leads"&&data?.total===0&&<p role="status" className="rounded-xl border border-border bg-card p-4">Nenhuma escola corresponde a estes filtros. Altere ou limpe os filtros para ver as restantes.</p>}
    {loading ? <p role="status">A carregar…</p> : data && (!canViewSchools ? <p className="rounded-xl border border-border bg-card p-4">A sua área ainda não tem ferramentas disponíveis.</p> : tab === "leads" ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-foreground">{archived?"Leads arquivados":"Negociações comerciais"}</h2>
        {manageTeam&&<button className={secondary} onClick={()=>{setPage(0);setArchived(v=>!v);}} aria-pressed={archived}><Archive size={16}/>{archived?"Ver activos":"Arquivados"}</button>}
        <div className="flex gap-2"><button className={secondary} aria-pressed={view==="kanban"} onClick={()=>setView("kanban")}><LayoutGrid className="h-4 w-4"/>Kanban</button><button className={secondary} aria-pressed={view==="lista"} onClick={()=>setView("lista")}><List className="h-4 w-4"/>Lista</button></div>
      </div>
      {view === "kanban" ? <CommercialPipeline leads={data.leads} stages={Object.entries(stages).map(([id,label])=>({id,label}))} renderLead={l=><article className="space-y-3 rounded-xl border border-border bg-card p-3 shadow-sm">
        <div className="min-w-0"><p className="break-words font-semibold text-foreground">{l.nome_escola}</p><p className="break-words text-xs text-muted-foreground">{[l.nome_contacto,l.telefone].filter(Boolean).join(" · ") || "Contacto por indicar"}</p>{qualification(l)}</div>
        <div className="flex flex-wrap gap-2">{intakeBadge(l)}{documentBadge(l)}{messageBadge(l)}</div>
        <p className="text-xs text-muted-foreground">Responsável: {ownerName(l.internal_owner_id)}</p>
        <div className="flex gap-2 rounded-xl border border-border bg-muted/30 p-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/><div className="min-w-0"><p className="break-words text-xs font-medium">{l.proxima_acao || "Sem próximo passo definido"}</p>{l.proxima_acao_data && <p className="text-xs text-muted-foreground">{new Date(l.proxima_acao_data).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p>}</div></div>
        {stageControl(l)}
        {leadAction(l)}
      </article>}/> : <div className="overflow-x-auto rounded-xl border border-border bg-card" role="region" tabIndex={0} aria-label="Escolas interessadas">
        <table className="w-full text-left"><thead className="bg-muted text-muted-foreground"><tr>{["Escola", "Etapa", "Responsável", "Próximo passo", "Acções"].map(x => <th key={x} scope="col" className="p-3 font-medium">{x}</th>)}</tr></thead>
          <tbody>{data.leads.map(l => <tr key={l.id} className="border-t border-border"><td className="p-3 font-medium">{l.nome_escola}<div className="text-xs text-muted-foreground">{l.nome_contacto} {l.telefone}</div>{qualification(l)}<div className="flex flex-wrap gap-2">{intakeBadge(l)}{documentBadge(l)}{messageBadge(l)}</div></td><td className="p-3">{stageControl(l) || commercialStatusLabel(l.etapa)}</td><td className="p-3">{ownerName(l.internal_owner_id)}</td><td className="p-3">{l.proxima_acao ?? "—"}{l.proxima_acao_data && <div className="text-xs text-muted-foreground">{new Date(l.proxima_acao_data).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</div>}</td><td className="p-3">{leadAction(l)}</td></tr>)}</tbody></table>
        {!data.leads.length && !filtered && <p className="p-5 text-muted-foreground">Ainda não há escolas interessadas.</p>}
      </div>}
      <div className="flex items-center justify-between"><span>{data.total} {data.total === 1 ? "escola" : "escolas"} {filtered ? "com estes filtros" : "no total"} · página {page+1}</span><div className="flex gap-2"><button className={secondary} disabled={page===0} onClick={() => setPage(p=>p-1)}><ChevronLeft className="h-4 w-4" />Anterior</button><button className={secondary} disabled={(page+1)*50>=data.total} onClick={()=>setPage(p=>p+1)}>Seguinte<ChevronRight className="h-4 w-4" /></button></div></div>
    </> : <div className="grid gap-3 sm:grid-cols-2">{owners.map(m => <article key={m.user_id} className="rounded-xl border border-border bg-card p-4 space-y-2"><div className="flex justify-between gap-2"><strong>{m.nome}</strong><span className="rounded-full bg-muted px-2 py-1 text-xs">{m.ativo ? "Activo" : "Inactivo"}</span></div><p className="text-muted-foreground">{areas[m.area]}</p><button className={secondary} disabled={busy} onClick={()=>open({kind:"member-area",member:m})}><Pencil className="h-4 w-4"/>Alterar área</button>{" "}<button className={secondary} disabled={busy} onClick={()=>void execute({action:"member_status",user_id:m.user_id,ativo:!m.ativo},false)}>{m.ativo ? "Desactivar" : "Reactivar"}</button></article>)}{!owners.length && <p className="text-muted-foreground">Ainda não há colaboradores na equipa.</p>}</div>)}
    {ficheId&&manageTeam&&<CommercialLeadFiche owners={owners} key={ficheId} id={ficheId} initialTab={ficheInitialTab} pendingDocuments={data?.leads.find(l=>l.id===ficheId)?.pending_documents??0} unreadMessages={data?.leads.find(l=>l.id===ficheId)?.unread_messages??0} onClose={()=>{setFicheId(null);setFicheInitialTab("ficha");void load(undefined,true);}} onChanged={()=>{workspace?.markChanged();void load(undefined,true);}}/>}
    <ModalShell open={!!modal} title={modal?.kind === "archive" ? (modal.lead.archived_at?"Restaurar lead":"Apagar lead") : modal?.kind === "member-area" ? "Alterar área de trabalho" : modal?.kind === "member" ? "Adicionar colaborador" : modal?.kind === "edit" ? "Editar acompanhamento" : "Nova escola interessada"} onClose={()=>{if(!busy)setModal(null);}} mobileFullscreen>
      {modal && <form className="space-y-3" onSubmit={submit}>
        {modal.kind === "archive" ? <p className="text-sm">{modal.lead.archived_at?"Restaurar":"Arquivar"} <strong>{modal.lead.nome_escola}</strong>? O histórico e os vínculos com a escola serão preservados.</p> : modal.kind === "member-area" ? <><p className="font-semibold">{modal.member.nome}</p><label className="block">Área de trabalho<select className={field} name="area" defaultValue={modal.member.area}>{Object.entries(areas).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></> : modal.kind === "member" ? <><label className="block">E-mail do colaborador (conta existente)<input className={field} name="email" type="email" required /></label><label className="block">Área de trabalho<select className={field} name="area">{Object.entries(areas).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></> : <>
          {modal.kind === "new" ? <><label className="block">Escola<input className={field} name="nome_escola" required maxLength={255}/></label><label className="block">Nome do contacto<input className={field} name="nome_contacto" maxLength={255}/></label><label className="block">Telefone<input className={field} name="telefone" type="tel" maxLength={50}/></label></> : <>
            <p className="font-semibold">{lead?.nome_escola}</p>
            {!(manageTeam&&(lead?.converted_at||lead?.etapa==="ganho"))&&<><label className="block">Etapa<select className={field} name="etapa" defaultValue={lead?.etapa}>{Object.entries(stages).filter(([k])=>k!=="ganho").map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label className="block">Por que não avançou? (se aplicável)<textarea className={field} name="motivo_perda" defaultValue={lead?.motivo_perda ?? ""} maxLength={2000}/></label></>}
            <label className="block">Próximo passo<input className={field} name="proxima_acao" defaultValue={lead?.proxima_acao ?? ""} maxLength={255}/></label>
            <label className="block">Prazo (horário de Angola)<input className={field} name="date" type="datetime-local" defaultValue={angolaDateTimeInput(lead?.proxima_acao_data??null)}/></label>
          </>}
          {manageTeam && <label className="block">Responsável<select className={field} name="owner" defaultValue={lead?.internal_owner_id ?? ""}><option value="">Sem responsável</option>{owners.filter(m=>m.ativo || m.user_id===lead?.internal_owner_id).map(m=><option key={m.user_id} value={m.user_id}>{m.nome}{m.ativo?"":" (inactivo)"}</option>)}</select></label>}
        </>}
        {formError && <p role="alert" className="text-red-600">{formError}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setModal(null)}>Cancelar</button><button className={modal.kind==="archive"&&!modal.lead.archived_at?"rounded-xl bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50":primary} disabled={busy} type="submit">{busy?"A guardar…":modal.kind==="archive"?(modal.lead.archived_at?"Restaurar":"Apagar lead"):"Guardar"}</button></div>
      </form>}
    </ModalShell>
  </section>;
}

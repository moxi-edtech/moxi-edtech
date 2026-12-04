"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, UsersRound, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { useWorkspaceGuard, useSuperAdminWorkspace, WorkspaceLink } from "./workspace-navigation";

import { commercialStages as stages, commercialStatusLabel } from "@/lib/crm/commercial-labels";
const areas = { comercial: "Comercial", implementacao: "Implementação", suporte: "Suporte", financeiro: "Financeiro", tecnologia: "Tecnologia" } as const;
type Member = { user_id: string; nome: string; area: keyof typeof areas; ativo: boolean };
type Lead = { id: string; nome_escola: string; nome_contacto: string | null; telefone: string | null; etapa: keyof typeof stages; motivo_perda: string | null; proxima_acao: string | null; proxima_acao_data: string | null; internal_owner_id: string | null; onboarding_request_id: string | null; updated_at: string | null };
type Payload = { leads: Lead[]; members: Member[]; total: number };
type Modal = { kind: "new" | "member" } | { kind: "edit"; lead: Lead };
const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm disabled:opacity-50";
const endpoint = "/api/super-admin/crm/operations";

export default function InternalCrm() {
  const [tab, setTab] = useState<"leads" | "team">("leads");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Payload | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const workspace = useSuperAdminWorkspace();
  useWorkspaceGuard("internal-crm", busy, !!modal);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const res = await fetch(endpoint + "?page=" + page, { cache: "no-store", signal });
      const payload = await res.json();
      if (!res.ok) { if (!signal?.aborted) setError(payload.error ?? "Não foi possível carregar. Tente novamente."); return; }
      if (!signal?.aborted) setData(payload);
    } catch { if (!signal?.aborted) setError("Não foi possível carregar. Tente novamente."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [page]);
  useEffect(() => { const ctrl = new AbortController(); void load(ctrl.signal); return () => ctrl.abort(); }, [load]);

  async function execute(body: Record<string, unknown>, fromModal: boolean) {
    if (busy) return;
    setBusy(true); setError(""); setFormError("");
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await res.json();
      if (!res.ok) { (fromModal ? setFormError : setError)(payload.error ?? "Não foi possível guardar. Tente novamente."); return; }
      setModal(null); workspace?.markChanged(); await load();
    } catch { (fromModal ? setFormError : setError)("Não foi possível guardar. Tente novamente."); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal) return;
    const form = new FormData(event.currentTarget);
    const val = (key: string) => String(form.get(key) ?? "");
    if (modal.kind === "member") void execute({ action: "member", email: val("email"), area: val("area") }, true);
    else if (modal.kind === "new") void execute({ action: "create", nome_escola: val("nome_escola"), nome_contacto: val("nome_contacto"), telefone: val("telefone"), internal_owner_id: val("owner") || null }, true);
    else if (modal.kind === "edit") void execute({ action: "edit", id: modal.lead.id, updated_at: modal.lead.updated_at, etapa: val("etapa"), motivo_perda: val("motivo_perda"), proxima_acao: val("proxima_acao"), proxima_acao_data: val("date") ? new Date(val("date")).toISOString() : null, internal_owner_id: val("owner") || null }, true);
  }
  function open(next: Modal) { setFormError(""); setModal(next); }
  const lead = modal?.kind === "edit" ? modal.lead : null;
  const owners = data?.members ?? [];
  const ownerName = (id: string | null) => owners.find(m => m.user_id === id)?.nome ?? "Sem responsável";
  return <section className="space-y-4 text-sm">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-klasse-green">Gestão comercial</h1><p className="text-muted-foreground">Acompanhe as escolas interessadas e organize a sua equipa.</p></div>
      <button className={primary} onClick={() => open({ kind: tab === "team" ? "member" : "new" })} disabled={busy}><Plus className="h-4 w-4" />{tab === "team" ? "Adicionar colaborador" : "Nova escola interessada"}</button>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="Gestão comercial">
      <button className={secondary} aria-pressed={tab === "leads"} onClick={() => setTab("leads")}>Escolas interessadas</button>
      <button className={secondary} aria-pressed={tab === "team"} onClick={() => setTab("team")}><UsersRound className="h-4 w-4" />Minha equipa</button>
      <WorkspaceLink className={secondary} href="/super-admin/onboarding">Activação de escolas</WorkspaceLink>
      <WorkspaceLink className={secondary} href="/super-admin/analise/comercial">Resultados</WorkspaceLink>
    </nav>
    {error && <div role="alert" className="rounded-xl border border-red-300 p-3 text-red-600">{error} <button onClick={() => void load()} className={secondary}><RefreshCw className="h-4 w-4" />Actualizar</button></div>}
    {loading ? <p role="status">A carregar…</p> : data && (tab === "leads" ? <>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left"><thead className="bg-muted text-muted-foreground"><tr>{["Escola", "Etapa", "Responsável", "Próximo passo", "Acções"].map(x => <th key={x} className="p-3 font-medium">{x}</th>)}</tr></thead>
          <tbody>{data.leads.map(l => <tr key={l.id} className="border-t border-border"><td className="p-3 font-medium">{l.nome_escola}<div className="text-xs text-muted-foreground">{l.nome_contacto} {l.telefone}</div></td><td className="p-3">{commercialStatusLabel(l.etapa)}</td><td className="p-3">{ownerName(l.internal_owner_id)}</td><td className="p-3">{l.proxima_acao ?? "—"}{l.proxima_acao_data && <div className="text-xs text-muted-foreground">{new Date(l.proxima_acao_data).toLocaleString("pt-AO")}</div>}</td><td className="p-3">{l.onboarding_request_id || l.etapa === "ganho" ? <WorkspaceLink className={secondary} href="/super-admin/onboarding">Ver activação</WorkspaceLink> : <button className={secondary} onClick={() => open({kind:"edit",lead:l})}><Pencil className="h-4 w-4" />Editar</button>}</td></tr>)}</tbody></table>
        {!data.leads.length && <p className="p-5 text-muted-foreground">Ainda não há escolas interessadas.</p>}
      </div>
      <div className="flex items-center justify-between"><span>{data.total} {data.total === 1 ? "escola" : "escolas"}</span><div className="flex gap-2"><button className={secondary} disabled={page===0} onClick={() => setPage(p=>p-1)}><ChevronLeft className="h-4 w-4" />Anterior</button><button className={secondary} disabled={(page+1)*50>=data.total} onClick={()=>setPage(p=>p+1)}>Seguinte<ChevronRight className="h-4 w-4" /></button></div></div>
    </> : <div className="grid gap-3 sm:grid-cols-2">{owners.map(m => <article key={m.user_id} className="rounded-xl border border-border bg-card p-4 space-y-2"><div className="flex justify-between gap-2"><strong>{m.nome}</strong><span className="rounded-full bg-muted px-2 py-1 text-xs">{m.ativo ? "Activo" : "Inactivo"}</span></div><p className="text-muted-foreground">{areas[m.area]}</p><button className={secondary} disabled={busy} onClick={()=>void execute({action:"member_status",user_id:m.user_id,ativo:!m.ativo},false)}>{m.ativo ? "Desactivar" : "Reactivar"}</button></article>)}{!owners.length && <p className="text-muted-foreground">Ainda não há colaboradores na equipa.</p>}</div>)}
    <ModalShell open={!!modal} title={modal?.kind === "member" ? "Adicionar colaborador" : modal?.kind === "edit" ? "Editar acompanhamento" : "Nova escola interessada"} onClose={()=>{if(!busy)setModal(null);}} mobileFullscreen>
      {modal && <form className="space-y-3" onSubmit={submit}>
        {modal.kind === "member" ? <><label className="block">E-mail do colaborador (conta existente)<input className={field} name="email" type="email" required /></label><label className="block">Área de trabalho<select className={field} name="area">{Object.entries(areas).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></> : <>
          {modal.kind === "new" ? <><label className="block">Escola<input className={field} name="nome_escola" required maxLength={255}/></label><label className="block">Nome do contacto<input className={field} name="nome_contacto" maxLength={255}/></label><label className="block">Telefone<input className={field} name="telefone" type="tel" maxLength={50}/></label></> : <>
            <p className="font-semibold">{lead?.nome_escola}</p>
            <label className="block">Etapa<select className={field} name="etapa" defaultValue={lead?.etapa}>{Object.entries(stages).filter(([k])=>k!=="ganho").map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label className="block">Por que não avançou? (se aplicável)<textarea className={field} name="motivo_perda" defaultValue={lead?.motivo_perda ?? ""} maxLength={2000}/></label>
            <label className="block">Próximo passo<input className={field} name="proxima_acao" defaultValue={lead?.proxima_acao ?? ""} maxLength={255}/></label>
            <label className="block">Prazo<input className={field} name="date" type="datetime-local" defaultValue={lead?.proxima_acao_data ? new Date(new Date(lead.proxima_acao_data).getTime()-new Date(lead.proxima_acao_data).getTimezoneOffset()*60000).toISOString().slice(0,16) : ""}/></label>
          </>}
          <label className="block">Responsável<select className={field} name="owner" defaultValue={lead?.internal_owner_id ?? ""}><option value="">Sem responsável</option>{owners.filter(m=>m.ativo || m.user_id===lead?.internal_owner_id).map(m=><option key={m.user_id} value={m.user_id}>{m.nome}{m.ativo?"":" (inactivo)"}</option>)}</select></label>
        </>}
        {formError && <p role="alert" className="text-red-600">{formError}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setModal(null)}>Cancelar</button><button className={primary} disabled={busy} type="submit">{busy?"A guardar…":"Guardar"}</button></div>
      </form>}
    </ModalShell>
  </section>;
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, Copy, FileText, Landmark, RefreshCw, Upload } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabaseClient";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";

type Charge = { id: string; due_on: string; period_end: string; amount_kz: number; status: "open" | "overdue" | "future" | "pending" | "paid" };
type Payment = { id: string; status: "pendente" | "confirmado" | "falhado"; valor_kz: number; created_at: string | null; periodo_inicio: string; periodo_fim: string; paid_on: string | null; proof_path: string | null; from_crm: boolean; reject_reason: string | null; charge_ids: string[] };
type Contract = { id: string; plano: PlanTier; ciclo: "mensal" | "anual"; status: string; valor_kz: number; metodo_pagamento: string; data_renovacao: string; contract_start?: string; contract_end?: string; contract_months?: number; first_due?: string; contract_expired?: boolean; payment_reference: string };
type CrmPayment = { id: string; amount_kz: number; paid_on: string; reference: string };
type Workspace = { state: "ready" | "not_started" | "reconciliation_required" | "no_subscription" | "not_applicable"; subscription?: Contract; charges?: Charge[]; payments?: Payment[]; bank?: { banco?: string; titular?: string; iban?: string; conta?: string; kwik?: string } | null; crm_confirmations?: CrmPayment[]; contract_calendar?: { inicio: string; meses: number; primeiro_vencimento: string } | null };
type Tab = "open" | "future" | "pending" | "paid" | "history";

const money = (value: number) => value.toLocaleString("pt-AO") + " Kz";
const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("pt-AO", { timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(value.length === 10 ? value + "T12:00:00+01:00" : value)) : "—";
const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(p => p.type === type)?.value ?? "").join("-");
};
const states: Record<Charge["status"], string> = { open: "Por pagar", overdue: "Vencida", future: "Futura", pending: "Em validação", paid: "Liquidada" };
const payStates: Record<Payment["status"], string> = { pendente: "Em validação", confirmado: "Confirmado", falhado: "Rejeitado" };
const contractStates: Record<string,string> = { activa: "Activa", pendente: "Pendente", suspensa: "Suspensa", cancelada: "Cancelada" };
const isOpen = (c: Charge) => c.status === "open" || c.status === "overdue";
const isPayable = (c: Charge) => isOpen(c) || c.status === "future";

export default function SaasBillingWorkspace({ escolaId, admin = false, subscriptionId, onUpdated }: { escolaId: string; admin?: boolean; subscriptionId?: string; onUpdated?: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [data, setData] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("open");
  const [selected, setSelected] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [firstDue, setFirstDue] = useState("");
  const [contractStart, setContractStart] = useState("");
  const [contractMonths, setContractMonths] = useState(12);
  const [crmId, setCrmId] = useState("");
  const [rejection, setRejection] = useState<{ id: string; reason: string } | null>(null);
  const attempt = useRef<{ id: string; path: string; uploaded: boolean } | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    setLoading(true); setError(false);
    try {
      const result = await (supabase as any).rpc("saas_billing_workspace", { p_school: escolaId });
      if (result.error || !result.data?.state) throw new Error("Falha ao consultar assinatura.");
      if (seq !== generation.current) return;
      const next = result.data as Workspace;
      setData(next);
      if (next.contract_calendar) {
        setContractStart(next.contract_calendar.inicio); setContractMonths(next.contract_calendar.meses); setFirstDue(next.contract_calendar.primeiro_vencimento);
      }
      setSelected(ids => ids.filter(id => next.charges?.some(c => c.id === id && isPayable(c))));
    } catch {
      if (seq === generation.current) { setData(null); setError(true); }
    } finally { if (seq === generation.current) setLoading(false); }
  }, [escolaId, supabase]);

  useEffect(() => {
    setData(null); setSelected([]); setFile(null); attempt.current = null;
    void refresh();
    return () => { generation.current++; };
  }, [refresh]);

  async function command(name: string, args: Record<string, unknown>) {
    const result = await (supabase as any).rpc(name, args);
    if (result.error || result.data?.ok !== true) {
      const messages: Record<string, string> = {
        SAAS_BILLING_CHARGE_UNAVAILABLE: "Uma mensalidade mudou de estado. Actualize e seleccione novamente.",
        SAAS_BILLING_CRM_TERMS_MISMATCH: "Confirme as condições comerciais no CRM antes de iniciar.",
        SAAS_BILLING_CRM_RECONCILIATION_REQUIRED: "Confirme os pagamentos anteriores no CRM antes de iniciar.",
        SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED: "Existem registos anteriores por reconciliar.",
        SAAS_BILLING_CRM_AMOUNT_OR_OWNER_MISMATCH: "O pagamento não coincide com o valor ou a escola do contrato.",
        SAAS_BILLING_PAYMENT_ALREADY_REVIEWED: "Este pagamento já foi analisado.",
        SAAS_BILLING_START_REVIEW_REQUIRED: "Confirme a data, o plano e o método de pagamento.",
        SAAS_BILLING_FORBIDDEN: "Não tem permissão para esta operação."
      };
      throw new Error(messages[result.error?.message ?? ""] ?? "Não foi possível concluir. Actualize e tente novamente.");
    }
    return result.data;
  }

  async function run(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await work(); } catch (e) { toast.error(e instanceof Error ? e.message : "Operação não concluída."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function clearAttempt() { attempt.current = null; }
  async function submit() {
    if (!data?.subscription || !file || selected.length === 0 || !paidOn) return;
    await run(async () => {
      const ext = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" }[file.type];
      if (!ext || file.size <= 0 || file.size > 10 * 1024 * 1024) throw new Error("Escolha um PDF, PNG ou JPG até 10 MB.");
      const id = attempt.current?.id ?? crypto.randomUUID();
      const path = escolaId + "/saas/" + id + "/proof." + ext;
      const current = attempt.current ?? { id, path, uploaded: false };
      attempt.current = current;
      if (!current.uploaded) {
        const upload = await supabase.storage.from("billing-proofs").upload(current.path, file, { contentType: file.type, upsert: false });
        // A lost upload response can leave the immutable object in Storage.
        if (upload.error && !/already exists|duplicate/i.test(upload.error.message)) throw new Error("Não foi possível carregar o comprovativo.");
        current.uploaded = true;
      }
      await command("saas_billing_submit", { p_subscription: data.subscription!.id, p_payment: id, p_charges: selected, p_proof_path: current.path, p_paid_on: paidOn });
      toast.success("Comprovativo enviado."); setSelected([]); setFile(null); clearAttempt(); setTab("pending"); await refresh();
    });
  }

  async function start() {
    if (!data?.subscription || !firstDue || !contractStart) return;
    await run(async () => {
      await command("saas_billing_start", { p_subscription: data.subscription!.id, p_first_due: firstDue, p_contract_start: contractStart, p_contract_months: contractMonths, p_crm_payment_id: crmId || null });
      toast.success("Mensalidades inicializadas."); await refresh(); onUpdated?.();
    });
  }

  async function review(payment: Payment, approve: boolean) {
    if (!data?.subscription) return;
    if (approve && !window.confirm("Confirmar a transferência de " + money(payment.valor_kz) + "?")) return;
    await run(async () => {
      await command("saas_billing_review", { p_subscription: data.subscription!.id, p_payment: payment.id, p_confirm: approve, p_reason: approve ? null : rejection?.reason.trim() });
      setRejection(null); toast.success(approve ? "Pagamento confirmado." : "Comprovativo rejeitado."); await refresh(); onUpdated?.();
    });
  }

  async function viewProof(path: string) {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      const result = await supabase.storage.from("billing-proofs").createSignedUrl(path, 120);
      if (result.error || !result.data?.signedUrl) throw new Error("Comprovativo indisponível.");
      if (tab) tab.location.href = result.data.signedUrl;
      else window.location.assign(result.data.signedUrl);
    } catch { tab?.close(); toast.error("Não foi possível abrir o comprovativo."); }
  }

  if (loading && !data) return <div className="flex justify-center py-12"><Spinner size={28} /></div>;
  if (error || !data) return <Card className="rounded-xl"><CardContent className="space-y-3 p-6"><p>Não foi possível carregar a assinatura.</p><Button variant="outline" onClick={refresh}><RefreshCw className="h-4 w-4 mr-2" /> Tentar novamente</Button></CardContent></Card>;
  if (!data.subscription || (subscriptionId && data.subscription.id !== subscriptionId)) return <Card className="rounded-xl"><CardContent className="p-6 text-sm text-muted-foreground">{data.state === "no_subscription" ? "A assinatura ainda não foi configurada." : "É necessário rever a assinatura vigente."}</CardContent></Card>;
  const contract = data.subscription;
  const charges = data.charges ?? [];
  const payments = data.payments ?? [];
  const crm = data.crm_confirmations ?? [];
  const open = charges.filter(isOpen), future = charges.filter(c => c.status === "future"), pending = charges.filter(c => c.status === "pending"), paid = charges.filter(c => c.status === "paid");
  const sum = (items: Charge[]) => items.reduce((total, c) => total + c.amount_kz, 0);
  const tabs = [{ id: "open", label: "Por pagar", n: open.length }, { id: "future", label: "Futuras", n: future.length }, { id: "pending", label: "Em validação", n: pending.length }, { id: "paid", label: "Pagas", n: paid.length }, { id: "history", label: "Histórico", n: payments.length }] as const;
  const list = tab === "open" ? open : tab === "future" ? future : tab === "pending" ? pending : paid;
  const shownPayments = tab === "pending" ? payments.filter(p => p.status === "pendente") : tab === "history" ? payments : [];
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success("Copiado."); }
    catch { toast.error("Não foi possível copiar. Seleccione e copie o valor."); }
  }
  const bankDetails = <div className="space-y-2">
    {data.bank?.iban || data.bank?.conta || data.bank?.kwik ? Object.entries({ Banco:data.bank?.banco,Titular:data.bank?.titular,IBAN:data.bank?.iban,Conta:data.bank?.conta,KWIK:data.bank?.kwik,"Referência":contract.payment_reference }).filter(([,v])=>Boolean(v)).map(([k,v])=><div className="flex flex-wrap items-center justify-between gap-2" key={k}><span className="text-muted-foreground">{k}</span><span className="min-w-0 flex-1 break-all text-right font-mono">{v}</span>{["IBAN","Conta","KWIK","Referência"].includes(k) && <Button size="sm" variant="outline" onClick={()=>copy(v!)}><Copy className="h-4 w-4 mr-1" /> Copiar</Button>}</div>) : <p className="text-muted-foreground">Dados bancários ainda não disponibilizados.</p>}
  </div>;
  return <div className="space-y-4 text-sm">
    {!admin && <Card className="rounded-xl border-border shadow-sm"><CardContent className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-muted-foreground">Plano contratado</p><h2 className="text-xl font-sora font-semibold text-foreground">{PLAN_NAMES[contract.plano] ?? contract.plano}</h2></div><span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{contractStates[contract.status] ?? contract.status}</span></div>
      <p className="mt-4 font-mono text-2xl font-semibold text-foreground">{money(contract.valor_kz)} <span className="text-sm font-normal text-muted-foreground">/{contract.ciclo === "anual" ? "ano" : "mês"}</span></p>
      {contract.contract_start && <div className="mt-4 grid gap-2 sm:grid-cols-2 text-muted-foreground"><p>Início: {date(contract.contract_start)}</p><p>Fim do contrato: {date(contract.contract_end)}</p><p>Duração: {contract.contract_months} meses</p><p>{contract.ciclo === "mensal" ? "Vencimento mensal: dia " + Number(contract.first_due?.slice(-2)) : "Primeiro vencimento: " + date(contract.first_due)}</p></div>}
      <p className="mt-1 text-muted-foreground">{open.length+future.length+pending.length===0 && contract.contract_end ? "Fim do contrato" : "Próximo vencimento"}: {date(contract.data_renovacao)}</p>
      {contract.contract_expired && <p className="mt-2 text-muted-foreground">Contrato terminado. Consulte a renovação junto do KLASSE.</p>}
    </CardContent></Card>}
    {data.state !== "ready" ? <Card className="rounded-xl"><CardHeader><CardTitle className="text-base">Mensalidades</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-muted-foreground">{admin ? "Confirme a primeira competência a cobrar. Nenhuma dívida anterior será criada automaticamente." : "O calendário de pagamentos está a ser preparado."}</p>
      {admin && contract.metodo_pagamento === "transferencia" && <div className="space-y-3">
        <label className="block space-y-1"><span>Início do contrato</span><input type="date" className="block w-full rounded-xl border border-border bg-card p-2.5" value={contractStart} onChange={e=>{setContractStart(e.target.value); if(!firstDue)setFirstDue(e.target.value)}} disabled={busy || !!data.contract_calendar} /></label>
        <label className="block space-y-1"><span>Duração (meses)</span><input type="number" min={1} max={60} className="block w-full rounded-xl border border-border bg-card p-2.5" value={contractMonths} onChange={e=>setContractMonths(Number(e.target.value))} disabled={busy || !!data.contract_calendar} /></label>
        <label className="block space-y-1"><span>Vencimento da primeira mensalidade</span><input className="block w-full rounded-xl border border-border bg-card p-2.5" type="date" value={firstDue} onChange={e => setFirstDue(e.target.value)} disabled={busy || !!data.contract_calendar} /></label>
        {crm.length > 0 && <label className="block space-y-1"><span>Pagamento anterior confirmado no CRM</span><select className="block w-full rounded-xl border border-border bg-card p-2.5" value={crmId} onChange={e => setCrmId(e.target.value)} disabled={busy}><option value="">Seleccionar pagamento</option>{crm.map(p => <option key={p.id} value={p.id}>{date(p.paid_on)} · {money(p.amount_kz)} · {p.reference}</option>)}</select></label>}
        {crm.length > 1 && <p className="text-muted-foreground">Existem vários pagamentos anteriores. É necessária reconciliação individual.</p>}
        <Button tone="gold" disabled={busy || !firstDue || !contractStart || contractMonths<1 || contractMonths>60 || crm.length > 1 || (crm.length === 1 && !crmId)} onClick={start}>Inicializar mensalidades</Button>
      </div>}
    {payments.length > 0 && <div className="space-y-2"><h3 className="font-medium">Histórico anterior</h3>{payments.map(p => <div key={p.id} className="rounded-xl border border-border p-3 space-y-1"><div className="flex justify-between gap-2"><span>{date(p.paid_on ?? p.created_at)}</span><strong>{money(p.valor_kz)}</strong></div><p className="text-xs text-muted-foreground">{payStates[p.status]}</p>{p.proof_path && <Button size="sm" variant="outline" onClick={() => viewProof(p.proof_path!)}>Ver comprovativo</Button>}</div>)}</div>}
    </CardContent></Card> : <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {[{ label: "Por pagar", value: sum(open), detail: open.length + " cobranças" }, { label: "Em validação", value: sum(pending), detail: pending.length + " cobranças" }, { label: "Total liquidado", value: sum(paid), detail: paid.length + " cobranças" }, { label: "Saldo futuro", value: sum(future), detail: future.length + " cobranças" }].map(item => <Card key={item.label} className="rounded-xl shadow-sm"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-2 break-words text-base sm:text-xl font-mono font-semibold">{money(item.value)}</p><p className="text-xs text-muted-foreground">{item.detail}</p></CardContent></Card>)}
    </div>
    <Card className="rounded-xl shadow-sm"><CardHeader className="flex flex-row items-center justify-between gap-2"><CardTitle className="text-base">Mensalidades</CardTitle><Button size="sm" variant="outline" disabled={busy || loading} onClick={refresh}><RefreshCw className="h-4 w-4 mr-2" /> Actualizar</Button></CardHeader><CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Estado das mensalidades">{tabs.map(t => <button key={t.id} type="button" aria-pressed={tab===t.id} disabled={busy} onClick={() => setTab(t.id)} className={"rounded-xl border px-3 py-2 text-xs font-medium " + (tab===t.id ? "border-klasse-gold text-foreground bg-muted" : "border-border text-muted-foreground")}>{t.label} ({t.n})</button>)}</div>
      {tab !== "history" && <div className="divide-y divide-border rounded-xl border border-border">
        {list.length === 0 ? <p className="p-5 text-center text-muted-foreground">Nenhuma mensalidade nesta lista.</p> : list.map(c => <div key={c.id} className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
          {!admin && (tab === "open" || tab === "future") && <input aria-label={"Seleccionar mensalidade de " + date(c.due_on)} type="checkbox" checked={selected.includes(c.id)} disabled={busy || (!selected.includes(c.id) && selected.length>=24)} onChange={e => { clearAttempt(); setSelected(ids => e.target.checked ? [...ids,c.id] : ids.filter(id=>id!==c.id)); }} className="h-4 w-4 accent-klasse-green" />}
          {tab !== "open" && tab !== "future" && (tab === "paid" ? <CheckCircle2 className="h-5 w-5 text-klasse-green dark:text-klasse-green-300" /> : <Clock3 className="h-5 w-5 text-muted-foreground" />)}
          <div className="min-w-0 flex-1"><p className="font-medium">{date(c.due_on)} – {date(c.period_end)}</p><p className="text-xs text-muted-foreground">{states[c.status]}</p></div><span className="font-mono font-semibold">{money(c.amount_kz)}</span>
        </div>)}
      </div>}
      {!admin && (tab === "open" || tab === "future") && selected.length>0 && <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
        <div className="flex justify-between gap-2"><span>Total seleccionado ({selected.length})</span><strong className="font-mono">{money(sum(charges.filter(c=>isPayable(c)&&selected.includes(c.id))))}</strong></div>
        <div className="rounded-xl border border-border bg-card p-3 space-y-2"><p className="font-medium">Dados bancários do KLASSE</p>{bankDetails}</div>
        <label className="block space-y-1"><span>Data da transferência</span><input type="date" max={today()} value={paidOn} disabled={busy} onChange={e=>{clearAttempt();setPaidOn(e.target.value)}} className="w-full rounded-xl border border-border bg-card p-2.5" /></label>
        <label className="block space-y-1"><span>Comprovativo da transferência</span><input type="file" accept="application/pdf,image/png,image/jpeg" disabled={busy} onChange={e=>{clearAttempt();setFile(e.target.files?.[0]??null)}} className="w-full rounded-xl border border-border bg-card p-2.5 text-sm" /></label>
        <Button tone="gold" fullWidth disabled={busy || !file || !paidOn} loading={busy} onClick={submit}><Upload className="h-4 w-4 mr-2" /> Enviar comprovativo</Button>
      </div>}
      {(tab==="history" || tab==="pending") && <div className="space-y-3">
        {shownPayments.length === 0 ? <p className="text-muted-foreground">Nenhum pagamento registado.</p> : shownPayments.map(p=><div className="rounded-xl border border-border p-4 space-y-2" key={p.id}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{money(p.valor_kz)}</span><span className="rounded-full bg-muted px-2 py-1 text-xs">{payStates[p.status]}</span></div>
          <p className="text-xs text-muted-foreground">Pagamento: {date(p.paid_on ?? p.created_at)} · {p.charge_ids.length ? p.charge_ids.length + " cobranças" : "Histórico anterior"}{p.from_crm ? " · Confirmado no CRM" : ""}</p>
          {p.charge_ids.length > 0 && <p className="text-xs text-muted-foreground">{charges.filter(c=>p.charge_ids.includes(c.id)).map(c=>date(c.due_on)).join(" · ")}</p>}
          {p.reject_reason && <p className="flex gap-2 text-sm text-muted-foreground"><AlertCircle className="h-4 w-4 shrink-0" />{p.reject_reason}</p>}
          {p.proof_path && <Button size="sm" variant="outline" disabled={busy} onClick={()=>viewProof(p.proof_path!)}><FileText className="h-4 w-4 mr-2" /> Ver comprovativo</Button>}
          {admin && p.status==="pendente" && p.proof_path && <div className="space-y-2">
            <div className="flex flex-wrap gap-2"><Button tone="gold" size="sm" disabled={busy} onClick={()=>review(p,true)}>Confirmar pagamento</Button><Button variant="outline" size="sm" disabled={busy} onClick={()=>setRejection({id:p.id,reason:""})}>Rejeitar</Button></div>
            {rejection?.id===p.id && <div className="space-y-2"><textarea aria-label="Motivo da rejeição" placeholder="Motivo da rejeição" maxLength={500} value={rejection.reason} onChange={e=>setRejection({id:p.id,reason:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2.5" /><Button size="sm" variant="outline" disabled={busy || !rejection.reason.trim()} onClick={()=>review(p,false)}>Confirmar rejeição</Button></div>}
          </div>}
        </div>)}
      </div>}
    </CardContent></Card>
    </>}
    {!admin && contract.metodo_pagamento==="transferencia" && !(selected.length>0 && (tab==="open" || tab==="future")) && <Card className="rounded-xl"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Landmark className="h-5 w-5 text-klasse-green dark:text-klasse-green-300" /> Dados bancários do KLASSE</CardTitle></CardHeader><CardContent className="space-y-2">
      {bankDetails}
    </CardContent></Card>}
  </div>;
}

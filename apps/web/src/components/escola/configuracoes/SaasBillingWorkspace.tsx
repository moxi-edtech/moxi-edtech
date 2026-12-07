"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, Copy, FileText, Landmark, RefreshCw, Upload } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabaseClient";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";

type Allocation = { charge_id: string; amount_kz: number };
type CrmAllocation = { sequence_no: number; amount_kz: number };
type Charge = { id: string; subscription_id: string; due_on: string; period_end: string; amount_kz: number; confirmed_kz: number; pending_kz: number; remaining_kz: number; available_kz: number; status: "open" | "overdue" | "future" | "pending" | "paid" };
type Payment = { confirmation_available?: boolean; id: string; status: "pendente" | "confirmado" | "falhado"; valor_kz: number; created_at: string | null; periodo_inicio: string; periodo_fim: string; paid_on: string | null; proof_path: string | null; from_crm: boolean; reject_reason: string | null; charge_ids: string[]; allocations: Allocation[] };
type Contract = { id: string; plano: PlanTier; ciclo: "mensal" | "anual"; status: string; valor_kz: number; metodo_pagamento: string; data_renovacao: string; registered_start?: string; contract_start?: string; contract_end?: string; contract_months?: number; first_due?: string; contract_expired?: boolean; payment_reference: string };
type CrmPayment = { id: string; amount_kz: number; paid_on: string; reference: string };
type Workspace = { state: "ready" | "not_started" | "reconciliation_required" | "no_subscription" | "not_applicable"; subscription?: Contract; charges?: Charge[]; payments?: Payment[]; bank?: { banco?: string; titular?: string; iban?: string; conta?: string; kwik?: string } | null; crm_confirmations?: CrmPayment[]; previous_contracts?: {id:string; plano:PlanTier; valor_kz:number; inicio:string; fim:string}[]; contract_calendar?: { inicio: string; meses: number; primeiro_vencimento: string } | null; linked_onboarding?: boolean; legacy_pending?: number; legacy_confirmed_through?: string | null };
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
const isPayable = (c: Charge) => (isOpen(c) || c.status === "future") && c.available_kz === c.amount_kz;
function paymentPrefix(charges: Charge[], subscriptionId: string) {
  const unpaid = charges.filter(c=>c.subscription_id===subscriptionId&&c.status!=="paid").sort((a,b)=>a.due_on.localeCompare(b.due_on));
  const blockedAt = unpaid.findIndex(c=>!isPayable(c));
  return blockedAt<0?unpaid:unpaid.slice(0,blockedAt);
}
function addMonthsISO(value: string, months: number) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return "";
  const next = new Date(Date.UTC(year, month-1+months, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();
  next.setUTCDate(Math.min(day,last));
  return next.toISOString().slice(0,10);
}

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
  const [contractMonths, setContractMonths] = useState(0);
  const [crmMapping, setCrmMapping] = useState<Record<string, CrmAllocation[]>>({});
  const [renewal, setRenewal] = useState<{months:number;plan:PlanTier;amount:string;reference:string;start:string;due:string}|null>(null);
  const [renewed,setRenewed]=useState(false);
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
      setContractStart(next.contract_calendar?.inicio ?? next.subscription?.registered_start ?? "");
      setContractMonths(next.contract_calendar?.meses ?? 0);
      setFirstDue(next.contract_calendar?.primeiro_vencimento ?? "");
      setCrmMapping({});
      setSelected(ids => {
        const prefix=paymentPrefix(next.charges??[],next.subscription?.id??"");
        const firstMissing=prefix.findIndex(c=>!ids.includes(c.id));
        return prefix.slice(0,firstMissing<0?prefix.length:firstMissing).map(c=>c.id);
      });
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
        SAAS_BILLING_FULL_AMOUNT_REQUIRED: "Cada mensalidade deve ser paga na totalidade.",
        SAAS_BILLING_OLDEST_FIRST: "Pague primeiro as mensalidades anteriores. Aguarde a validação dos comprovativos pendentes.",
        SAAS_BILLING_ALLOCATION_TOTAL_MISMATCH: "O valor da transferência deve corresponder ao total das mensalidades.",
        SAAS_BILLING_INVALID_ALLOCATION: "Confirme os valores e as mensalidades seleccionadas.",
        SAAS_BILLING_RENEWAL_UNSETTLED: "Liquide as mensalidades e analise os comprovativos pendentes antes de renovar.",
        SAAS_BILLING_RENEWAL_NOT_DUE: "A renovação só pode ser efectiva após o fim do contrato.",
        SAAS_BILLING_RENEWAL_INVALID: "Confirme o novo contrato e as datas.",
        SAAS_BILLING_CHARGE_UNAVAILABLE: "Uma mensalidade mudou de estado. Actualize e seleccione novamente.",
        SAAS_BILLING_CRM_TERMS_MISMATCH: "Confirme as condições comerciais no CRM antes de iniciar.",
        SAAS_BILLING_CRM_RECONCILIATION_REQUIRED: "Confirme os pagamentos anteriores no CRM antes de iniciar.",
        SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED: "Existem registos anteriores por reconciliar.",
        SAAS_BILLING_LEGACY_BACKDATED: "Escolha a primeira cobrança a partir de hoje.",
        SAAS_BILLING_LEGACY_PENDING: "Analise os comprovativos anteriores antes de iniciar as mensalidades.",
        SAAS_BILLING_LEGACY_OVERLAP: "A primeira cobrança não pode coincidir com um período já pago.",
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
      const prefix=paymentPrefix(data.charges??[],data.subscription!.id).slice(0,selected.length);
      if(prefix.length!==selected.length||prefix.some(c=>!selected.includes(c.id))) throw new Error("Seleccione as mensalidades mais antigas primeiro.");
      const allocations = prefix.map(c=>({charge_id:c.id,amount_kz:c.amount_kz}));
      await command("saas_billing_submit", { p_subscription: data.subscription!.id, p_payment: id, p_allocations: allocations, p_proof_path: current.path, p_paid_on: paidOn });
      toast.success("Comprovativo enviado."); setSelected([]); setFile(null); clearAttempt(); setTab("pending"); await refresh();
    });
  }

  async function start() {
    if (!data?.subscription || !firstDue || !contractStart) return;
    if (!window.confirm("Confirmar o calendário e gerar as mensalidades a partir de " + date(firstDue) + "?")) return;
    await run(async () => {
      await command("saas_billing_start", { p_subscription: data.subscription!.id, p_first_due: firstDue, p_contract_start: contractStart, p_contract_months: contractMonths, p_crm_allocations: (data.crm_confirmations??[]).map(p=>({payment_id:p.id,allocations:crmMapping[p.id]??[]})) });
      toast.success("Mensalidades inicializadas."); await refresh(); onUpdated?.();
    });
  }

  async function renew() {
    if (!data?.subscription || !renewal) return;
    if (!window.confirm("Confirmar o novo contrato? O histórico anterior será preservado.")) return;
    await run(async()=>{
      await command("saas_billing_renew",{p_subscription:data.subscription!.id,p_months:renewal.months,p_plan:renewal.plan,p_amount:Number(renewal.amount),p_reference:renewal.reference.trim(),p_start_on:renewal.start,p_first_due:renewal.due});
      setRenewed(true);setRenewal(null);toast.success("Contrato renovado.");await refresh();onUpdated?.();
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

  function downloadConfirmation(paymentId: string) {
    window.location.assign("/api/escola/"+encodeURIComponent(escolaId)+"/billing/payments/"+encodeURIComponent(paymentId)+"/confirmation");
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
  if (renewed && admin) return <Card className="rounded-xl"><CardContent className="space-y-2 p-4"><p className="font-medium">Contrato renovado.</p><p className="text-muted-foreground">Abra a nova assinatura na lista de cobranças.</p></CardContent></Card>;
  if (!data.subscription || (subscriptionId && data.subscription.id !== subscriptionId)) return <Card className="rounded-xl"><CardContent className="p-6 text-sm text-muted-foreground">{data.state === "no_subscription" ? "A assinatura ainda não foi configurada." : "É necessário rever a assinatura vigente."}</CardContent></Card>;
  const contract = data.subscription;
  const charges = data.charges ?? [];
  const payments = data.payments ?? [];
  const crm = data.crm_confirmations ?? [];
  const currentCharges=charges.filter(c=>c.subscription_id===contract.id);
  const open = currentCharges.filter(isOpen), future = currentCharges.filter(c => c.status === "future"), pending = currentCharges.filter(c => c.status === "pending"), paid = charges.filter(c => c.status === "paid");
  const sum = (items: Charge[]) => items.reduce((total, c) => total + c.remaining_kz, 0);
  const payablePrefix=paymentPrefix(currentCharges,contract.id);
  const selectedAmount=currentCharges.filter(c=>selected.includes(c.id)).reduce((n,c)=>n+c.amount_kz,0);
  const validSelection=selected.length>0&&selected.length<=payablePrefix.length&&payablePrefix.slice(0,selected.length).every(c=>selected.includes(c.id));
  const termEnd=contractStart&&contractMonths>=1&&contractMonths<=60?addMonthsISO(contractStart,contractMonths):"";
  const schedule=firstDue&&termEnd?Array.from({length:60},(_,sequence_no)=>({sequence_no,due:addMonthsISO(firstDue,sequence_no*(contract.ciclo==="anual"?12:1))})).filter(c=>c.due&&c.due<termEnd):[];
  const legacyMinDue = data.legacy_confirmed_through && data.legacy_confirmed_through >= today()
    ? (()=>{const d=new Date(data.legacy_confirmed_through+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);})() : today();
  const canInitialize=contract.metodo_pagamento==="transferencia" && ["activa","pendente"].includes(contract.status) && contract.valor_kz>0 && !(data.legacy_pending??0) && (!data.linked_onboarding||!!data.contract_calendar);
  const validDates=!!firstDue&&!!contractStart&&firstDue>=contractStart&&firstDue<termEnd&&(!!data.contract_calendar||firstDue>=legacyMinDue)&&(contract.ciclo!=="anual"||contractMonths%12===0);
  const mappedTotals=new Map<number,number>();
  for(const p of crm) for(const al of crmMapping[p.id]??[]) mappedTotals.set(al.sequence_no,(mappedTotals.get(al.sequence_no)??0)+al.amount_kz);
  const validCrm=crm.every(p=>{
    const rows=crmMapping[p.id]??[];
    return rows.length>0&&new Set(rows.map(x=>x.sequence_no)).size===rows.length&&rows.every(x=>x.amount_kz===contract.valor_kz&&schedule.some(c=>c.sequence_no===x.sequence_no))&&rows.reduce((n,x)=>n+x.amount_kz,0)===p.amount_kz;
  })&&Array.from(mappedTotals.values()).every(v=>v===contract.valor_kz)&&Array.from(mappedTotals.keys()).sort((a,b)=>a-b).every((v,i)=>v===i)&&crm.every(p=>{const seq=(crmMapping[p.id]??[]).map(x=>x.sequence_no).sort((a,b)=>a-b);return seq.every((v,i)=>v===seq[0]+i);});
  const settled=currentCharges.length>0&&currentCharges.every(c=>c.remaining_kz===0&&c.pending_kz===0);
  const tabs = [{ id: "open", label: "Por pagar", n: open.length }, { id: "future", label: "Futuras", n: future.length }, { id: "pending", label: "Em validação", n: pending.length }, { id: "paid", label: "Pagas", n: paid.length }, { id: "history", label: "Histórico", n: payments.length }] as const;
  const list = tab === "open" ? open : tab === "future" ? future : tab === "pending" ? pending : paid;
  const shownPayments = tab === "pending" ? payments.filter(p => p.status === "pendente") : tab === "history" ? payments : tab === "paid" ? payments.filter(p => p.status==="confirmado" && p.confirmation_available && p.charge_ids.some(id=>currentCharges.some(c=>c.id===id))) : [];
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
      {data.state==="ready" && <p className="mt-1 text-muted-foreground">{open.length+future.length+pending.length===0 && contract.contract_end ? "Fim do contrato" : "Próximo vencimento"}: {date(contract.data_renovacao)}</p>}
      {data.state!=="ready" && contract.registered_start && <p className="mt-2 text-muted-foreground">Início registado: {date(contract.registered_start)}</p>}
      {contract.contract_expired && <p className="mt-2 text-muted-foreground">Contrato terminado. Consulte a renovação junto do KLASSE.</p>}
    </CardContent></Card>}
    {!admin && <Card className="rounded-xl"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Landmark className="h-5 w-5 text-klasse-green dark:text-klasse-green-300" /> Dados bancários do KLASSE</CardTitle></CardHeader><CardContent>{bankDetails}</CardContent></Card>}
    {data.state !== "ready" ? <Card className="rounded-xl"><CardHeader><CardTitle className="text-base">Mensalidades</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-muted-foreground">{admin ? "Defina o calendário de pagamentos da assinatura existente." : "As mensalidades ainda não foram disponibilizadas."}</p>
      {!admin && <Button size="sm" variant="outline" disabled={loading} onClick={refresh}><RefreshCw className="h-4 w-4 mr-2" /> Actualizar</Button>}
      {admin && <p className="font-medium">{PLAN_NAMES[contract.plano]??contract.plano} · {money(contract.valor_kz)} / {contract.ciclo==="anual"?"ano":"mês"}</p>}
      {admin && data.linked_onboarding && !data.contract_calendar && <p className="text-sm text-muted-foreground">Complete o calendário nas condições comerciais já publicadas no <a className="underline" href="/super-admin/onboarding">acompanhamento da escola</a>.</p>}
      {admin && (data.legacy_pending??0)>0 && <p className="text-sm text-muted-foreground">Existem comprovativos anteriores em validação. Analise-os antes de iniciar o calendário.</p>}
      {admin && data.legacy_confirmed_through && <p className="text-sm text-muted-foreground">Último período confirmado: {date(data.legacy_confirmed_through)}</p>}
      {admin && canInitialize && <div className="space-y-3">
        <label className="block space-y-1"><span>Início do contrato</span><input type="date" className="block w-full rounded-xl border border-border bg-card p-2.5" value={contractStart} onChange={e=>setContractStart(e.target.value)} disabled={busy || !!data.contract_calendar} /></label>
        <label className="block space-y-1"><span>Duração (meses)</span><input type="number" min={1} max={60} className="block w-full rounded-xl border border-border bg-card p-2.5" placeholder="Seleccionar duração" value={contractMonths||""} onChange={e=>setContractMonths(Number(e.target.value))} disabled={busy || !!data.contract_calendar} /></label>
        <label className="block space-y-1"><span>Primeira cobrança a emitir</span><input className="block w-full rounded-xl border border-border bg-card p-2.5" type="date" min={data.contract_calendar?undefined:legacyMinDue} value={firstDue} onChange={e => setFirstDue(e.target.value)} disabled={busy || !!data.contract_calendar} /></label>
        {crm.length>0 && <div className="space-y-3"><p className="font-medium">Pagamentos confirmados no CRM</p><p className="text-muted-foreground">Associe cada transferência às mensalidades completas, começando pela mais antiga.</p>
          {crm.map(p=><div key={p.id} className="space-y-2 rounded-xl border border-border p-3">
            <p className="font-medium">{money(p.amount_kz)} · {date(p.paid_on)}</p><p className="text-xs text-muted-foreground break-all">{p.reference}</p>
            {(crmMapping[p.id]??[]).map((row,index)=><div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
              <select aria-label="Mensalidade" className="min-w-0 rounded-xl border border-border bg-card p-2" value={row.sequence_no} onChange={e=>setCrmMapping(prev=>({...prev,[p.id]:prev[p.id].map((x,i)=>i===index?{...x,sequence_no:Number(e.target.value)}:x)}))}><option value={-1}>Seleccionar</option>{schedule.map(c=><option key={c.sequence_no} value={c.sequence_no}>{date(c.due)}</option>)}</select>
              <span className="font-mono text-xs">{money(contract.valor_kz)}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={()=>setCrmMapping(prev=>({...prev,[p.id]:prev[p.id].filter((_,i)=>i!==index)}))}>Remover</Button>
            </div>)}
            <Button size="sm" variant="outline" disabled={busy||!schedule.length||(crmMapping[p.id]?.length??0)>=schedule.length||(crmMapping[p.id]??[]).length*contract.valor_kz+contract.valor_kz>p.amount_kz} onClick={()=>setCrmMapping(prev=>({...prev,[p.id]:[...(prev[p.id]??[]),{sequence_no:-1,amount_kz:contract.valor_kz}]}))}>Associar mensalidade</Button>
            <p className="text-xs text-muted-foreground">Por distribuir: {money(p.amount_kz-(crmMapping[p.id]??[]).reduce((n,x)=>n+x.amount_kz,0))}</p>
          </div>)}
        </div>}
        {validDates&&schedule.length>0&&<div className="rounded-xl border border-border p-3 space-y-1"><p className="font-medium">{schedule.length} {contract.ciclo==="anual"?"cobranças anuais":"mensalidades"} · {money(schedule.length*contract.valor_kz)}</p><p className="text-xs text-muted-foreground">{date(schedule[0].due)} — {date(schedule[schedule.length-1].due)}</p></div>}
        <Button tone="gold" disabled={busy || !validDates || !Number.isInteger(contractMonths) || contractMonths<1 || contractMonths>60 || !schedule.length || !validCrm} onClick={start}>Inicializar mensalidades</Button>
      </div>}
    </CardContent></Card> : <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {[{ label: "Por pagar", value: sum(open), detail: open.length + " cobranças" }, { label: "Em validação", value: currentCharges.reduce((n,c)=>n+c.pending_kz,0), detail: pending.length + " cobranças" }, { label: "Total liquidado", value: currentCharges.reduce((n,c)=>n+c.confirmed_kz,0), detail: currentCharges.filter(c=>c.status==="paid").length + " cobranças" }, { label: "Saldo futuro", value: sum(future), detail: future.length + " cobranças" }].map(item => <Card key={item.label} className="rounded-xl shadow-sm"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-2 break-words text-base sm:text-xl font-mono font-semibold">{money(item.value)}</p><p className="text-xs text-muted-foreground">{item.detail}</p></CardContent></Card>)}
    </div>
    <Card className="rounded-xl shadow-sm"><CardHeader className="flex flex-row items-center justify-between gap-2"><CardTitle className="text-base">Mensalidades</CardTitle><Button size="sm" variant="outline" disabled={busy || loading} onClick={refresh}><RefreshCw className="h-4 w-4 mr-2" /> Actualizar</Button></CardHeader><CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Estado das mensalidades">{tabs.map(t => <button key={t.id} type="button" aria-pressed={tab===t.id} disabled={busy} onClick={() => setTab(t.id)} className={"rounded-xl border px-3 py-2 text-xs font-medium " + (tab===t.id ? "border-klasse-gold text-foreground bg-muted" : "border-border text-muted-foreground")}>{t.label} ({t.n})</button>)}</div>
      {!admin && (tab==="open"||tab==="future") && <p className="text-xs text-muted-foreground">Seleccione as mensalidades mais antigas primeiro.</p>}
      {tab !== "history" && <div className="divide-y divide-border rounded-xl border border-border">
        {list.length === 0 ? <p className="p-5 text-center text-muted-foreground">Nenhuma mensalidade nesta lista.</p> : list.map(c => <div key={c.id} className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
          {!admin && (tab === "open" || tab === "future") && <input aria-label={"Seleccionar mensalidade de " + date(c.due_on)} type="checkbox" checked={selected.includes(c.id)} disabled={busy || (!selected.includes(c.id) && payablePrefix[selected.length]?.id!==c.id)} onChange={e => { clearAttempt(); setSelected(ids => e.target.checked ? [...ids,c.id] : ids.slice(0,ids.indexOf(c.id))); }} className="h-4 w-4 accent-klasse-green" />}
          {tab !== "open" && tab !== "future" && (tab === "paid" ? <CheckCircle2 className="h-5 w-5 text-klasse-green dark:text-klasse-green-300" /> : <Clock3 className="h-5 w-5 text-muted-foreground" />)}
          <div className="min-w-0 flex-1"><p className="font-medium">{date(c.due_on)} – {date(c.period_end)}</p><p className="text-xs text-muted-foreground">{states[c.status]}{c.pending_kz>0?" · Em validação "+money(c.pending_kz):""}</p></div><span className="font-mono font-semibold">{money(c.status==="paid"?c.amount_kz:c.remaining_kz)}</span>
        </div>)}
      </div>}
      {!admin && (tab === "open" || tab === "future") && selected.length>0 && <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
        <div className="flex justify-between gap-2"><span>Total seleccionado ({selected.length})</span><strong className="font-mono">{money(selectedAmount)}</strong></div>
        <label className="block space-y-1"><span>Data da transferência</span><input type="date" max={today()} value={paidOn} disabled={busy} onChange={e=>{clearAttempt();setPaidOn(e.target.value)}} className="w-full rounded-xl border border-border bg-card p-2.5" /></label>
        <label className="block space-y-1"><span>Comprovativo da transferência</span><input type="file" accept="application/pdf,image/png,image/jpeg" disabled={busy} onChange={e=>{clearAttempt();setFile(e.target.files?.[0]??null)}} className="w-full rounded-xl border border-border bg-card p-2.5 text-sm" /></label>
        <Button tone="gold" fullWidth disabled={busy || !file || !paidOn || !validSelection} loading={busy} onClick={submit}><Upload className="h-4 w-4 mr-2" /> Enviar comprovativo</Button>
      </div>}
      {(tab==="history" || tab==="pending" || (tab==="paid" && shownPayments.length>0)) && <div className="space-y-3">
        {shownPayments.length === 0 ? <p className="text-muted-foreground">Nenhum pagamento registado.</p> : shownPayments.map(p=><div className="rounded-xl border border-border p-4 space-y-2" key={p.id}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{money(p.valor_kz)}</span><span className="rounded-full bg-muted px-2 py-1 text-xs">{payStates[p.status]}</span></div>
          <p className="text-xs text-muted-foreground">Pagamento: {date(p.paid_on ?? p.created_at)} · {p.charge_ids.length ? p.charge_ids.length + " cobranças" : "Histórico anterior"}{p.from_crm ? " · Confirmado no CRM" : ""}</p>
          {p.charge_ids.length > 0 && <p className="text-xs text-muted-foreground">{(p.allocations??[]).map(al=>{const c=charges.find(x=>x.id===al.charge_id);return date(c?.due_on)+" — "+money(al.amount_kz)}).join(" · ")}</p>}
          {p.reject_reason && <p className="flex gap-2 text-sm text-muted-foreground"><AlertCircle className="h-4 w-4 shrink-0" />{p.reject_reason}</p>}
          {p.proof_path && <Button size="sm" variant="outline" disabled={busy} onClick={()=>viewProof(p.proof_path!)}><FileText className="h-4 w-4 mr-2" /> Ver comprovativo enviado</Button>}
          {p.status==="confirmado"&&p.confirmation_available&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>downloadConfirmation(p.id)}><FileText className="h-4 w-4 mr-2" /> Descarregar confirmação</Button>}
          {admin && p.status==="pendente" && p.proof_path && <div className="space-y-2">
            <div className="flex flex-wrap gap-2"><Button tone="gold" size="sm" disabled={busy} onClick={()=>review(p,true)}>Confirmar pagamento</Button><Button variant="outline" size="sm" disabled={busy} onClick={()=>setRejection({id:p.id,reason:""})}>Rejeitar</Button></div>
            {rejection?.id===p.id && <div className="space-y-2"><textarea aria-label="Motivo da rejeição" placeholder="Motivo da rejeição" maxLength={500} value={rejection.reason} onChange={e=>setRejection({id:p.id,reason:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2.5" /><Button size="sm" variant="outline" disabled={busy || !rejection.reason.trim()} onClick={()=>review(p,false)}>Confirmar rejeição</Button></div>}
          </div>}
        </div>)}
      </div>}
    </CardContent></Card>
    {admin&&contract.contract_expired&&<Card className="rounded-xl"><CardHeader><CardTitle className="text-base">Renovação do contrato</CardTitle></CardHeader><CardContent className="space-y-3">
      {!settled?<p className="text-muted-foreground">Existem mensalidades ou pagamentos por regularizar.</p>:!renewal?<Button tone="gold" onClick={()=>setRenewal({months:contract.contract_months??12,plan:contract.plano,amount:String(contract.valor_kz),reference:"",start:today(),due:today()})}>Renovar contrato</Button>:<>
        <label className="block space-y-1">Início<input type="date" min={contract.contract_end} max={today()} value={renewal.start} onChange={e=>setRenewal({...renewal,start:e.target.value,due:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2"/></label>
        <label className="block space-y-1">Primeiro vencimento<input type="date" min={renewal.start} value={renewal.due} onChange={e=>setRenewal({...renewal,due:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2"/></label>
        <label className="block space-y-1">Duração (meses)<input type="number" min={1} max={60} step={1} value={renewal.months} onChange={e=>setRenewal({...renewal,months:Number(e.target.value)})} className="w-full rounded-xl border border-border bg-card p-2"/></label>
        <label className="block space-y-1">Plano<select value={renewal.plan} onChange={e=>setRenewal({...renewal,plan:e.target.value as PlanTier})} className="w-full rounded-xl border border-border bg-card p-2">{Object.entries(PLAN_NAMES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="block space-y-1">Mensalidade (Kz)<input type="number" min={1} step={1} value={renewal.amount} onChange={e=>setRenewal({...renewal,amount:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2"/></label>
        <label className="block space-y-1">Referência do acordo<input value={renewal.reference} maxLength={200} onChange={e=>setRenewal({...renewal,reference:e.target.value})} className="w-full rounded-xl border border-border bg-card p-2"/></label>
        <Button tone="gold" disabled={busy||!renewal.reference.trim()||!renewal.start||!renewal.due||!Number.isSafeInteger(renewal.months)||renewal.months<1||renewal.months>60||!Number.isSafeInteger(Number(renewal.amount))||Number(renewal.amount)<=0} onClick={renew}>Confirmar renovação</Button>
      </>}
    </CardContent></Card>}
    {(data.previous_contracts??[]).length>0&&<Card className="rounded-xl"><CardHeader><CardTitle className="text-base">Contratos anteriores</CardTitle></CardHeader><CardContent className="divide-y divide-border">{data.previous_contracts!.map(c=><div key={c.id} className="py-3 flex flex-wrap justify-between gap-2"><div><p className="font-medium">{PLAN_NAMES[c.plano]}</p><p className="text-muted-foreground text-xs">{date(c.inicio)} — {date(c.fim)}</p></div><span className="font-mono">{money(c.valor_kz)}</span></div>)}</CardContent></Card>}
    </>}
    {data.state!=="ready" && <Card className="rounded-xl"><CardHeader><CardTitle className="text-base">Histórico de pagamentos</CardTitle></CardHeader><CardContent className="space-y-2">{payments.length===0?<p className="text-muted-foreground">Nenhum pagamento registado.</p>:payments.map(p=><div key={p.id} className="rounded-xl border border-border p-3 space-y-1"><div className="flex justify-between gap-2"><span>{date(p.paid_on??p.created_at)}</span><strong>{money(p.valor_kz)}</strong></div><p className="text-xs text-muted-foreground">{payStates[p.status]} · {date(p.periodo_inicio)} — {date(p.periodo_fim)}</p>{p.proof_path&&<Button size="sm" variant="outline" onClick={()=>viewProof(p.proof_path!)}>Ver comprovativo</Button>}</div>)}</CardContent></Card>}
  </div>;
}

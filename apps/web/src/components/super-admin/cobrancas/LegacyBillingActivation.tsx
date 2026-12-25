"use client";

import { useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabaseClient";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import { Button } from "@/components/ui/Button";
import WorkspaceStep from "@/components/super-admin/WorkspaceStep";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

export type UnconfiguredSchool = { escola_id: string; nome: string; plano: PlanTier };

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const errors: Record<string, string> = {
  SAAS_BILLING_FORBIDDEN: "Não tem permissão para esta operação.",
  SAAS_BILLING_START_REVIEW_REQUIRED: "Confirme o valor e as datas do contrato.",
  SAAS_BILLING_LEGACY_BACKDATED: "Escolha a primeira cobrança a partir de hoje.",
  SAAS_BILLING_START_CONFLICT: "Já existe uma assinatura com outras condições. Actualize a lista.",
  SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED: "Já existem registos comerciais. Reveja a assinatura antes de continuar.",
  SAAS_BILLING_CRM_RECONCILIATION_REQUIRED: "Existe um acompanhamento comercial associado. Reveja as condições no CRM.",
};

export default function LegacyBillingActivation({ school, onClose, onUpdated }: {
  school: UnconfiguredSchool; onClose: () => void; onUpdated: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [amount, setAmount] = useState("");
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [months, setMonths] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  useWorkspaceGuard("legacy-billing-activation", busy, Boolean(amount || start || due || months));
  const end = useMemo(() => {
    if (!start || !Number.isInteger(Number(months)) || Number(months) < 1 || Number(months) > 60) return "";
    const [y,m,d] = start.split("-").map(Number);
    const next = new Date(Date.UTC(y,m-1+Number(months),1));
    next.setUTCDate(Math.min(d,new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate()));
    return next.toISOString().slice(0,10);
  }, [start, months]);
  const valid = Number.isInteger(Number(amount)) && Number(amount)>0 && Number(amount)<=100000000 && !!end && !!due && due>=start && due>=today() && due<end;
  async function activate() {
    if (!valid || inFlight.current) return;
    inFlight.current=true; setBusy(true); setError("");
    try {
      const result = await (supabase as any).rpc("saas_billing_activate_legacy", {
        p_school: school.escola_id, p_expected_plan: school.plano, p_amount: Number(amount), p_contract_start: start, p_first_due: due, p_contract_months: Number(months),
      });
      if(result.error || result.data?.ok !== true) throw new Error(errors[result.error?.message ?? ""] ?? "Não foi possível iniciar a cobrança. Tente novamente.");
      toast.success("Período de cobrança iniciado."); onUpdated();
    } catch(e) { setError(e instanceof Error ? e.message : "Não foi possível iniciar a cobrança."); }
    finally { inFlight.current=false; setBusy(false); }
  }
  const field="w-full rounded-xl border border-border bg-card p-2.5 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  return <WorkspaceStep title="Iniciar período de cobrança" busy={busy} onClose={onClose}>
    <div className="space-y-4 text-sm">
      <div><p className="font-semibold text-foreground">{school.nome}</p><p className="text-muted-foreground">{PLAN_NAMES[school.plano]} · Mensal · Transferência bancária</p></div>
      <form className="space-y-4" onSubmit={e=>{e.preventDefault(); void activate();}}>
        <label className="block space-y-1">Mensalidade acordada (Kz)<input required type="number" min={1} max={100000000} step={1} value={amount} onChange={e=>setAmount(e.target.value)} disabled={busy} className={field}/></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">Início do contrato<input required type="date" value={start} onChange={e=>setStart(e.target.value)} disabled={busy} className={field}/></label>
          <label className="block space-y-1">Primeiro vencimento<input required type="date" min={start>today()?start:today()} value={due} onChange={e=>setDue(e.target.value)} disabled={busy} className={field}/></label>
        </div>
        <label className="block space-y-1">Duração (meses)<input required type="number" min={1} max={60} step={1} value={months} onChange={e=>setMonths(e.target.value)} disabled={busy} className={field}/></label>
        {valid && <p className="rounded-xl border border-border p-3">Mensalidade: <strong>{Number(amount).toLocaleString("pt-AO")} Kz</strong> · Fim do contrato: {end.split("-").reverse().join("/")}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}><X className="mr-2 h-4 w-4"/>Cancelar</Button>
          <Button type="submit" tone="gold" disabled={!valid||busy} loading={busy}><Check className="mr-2 h-4 w-4"/>Iniciar cobrança</Button>
        </div>
      </form>
    </div>
  </WorkspaceStep>;
}

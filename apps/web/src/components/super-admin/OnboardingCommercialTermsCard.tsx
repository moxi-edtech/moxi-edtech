"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { commercialPlans, commercialTermsSchema, readCommercialTerms, type CommercialTerms } from "@/lib/crm/onboarding-commercial-terms";

type Saved = { financeiro: unknown; condicoes_publicadas: unknown; updated_at: string };
type Props = { id: string; updatedAt: string | null; financeiro: unknown; publication: unknown; disabled: boolean; onSaved: (saved: Saved) => void };
const input = "mt-1 min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground";
const label = "block min-w-0 text-sm font-medium text-foreground";

export function OnboardingCommercialTermsCard({ id, updatedAt, financeiro, publication, disabled, onSaved }: Props) {
  const shown = readCommercialTerms(publication);
  const current = financeiro && typeof financeiro === "object" && !Array.isArray(financeiro) ? financeiro as Record<string, unknown> : {};
  const initialPlan = shown?.plano ?? current.plano_interesse;
  const [plan, setPlan] = useState(() => typeof initialPlan === "string" && Object.prototype.hasOwnProperty.call(commercialPlans, initialPlan) ? initialPlan : "");
  const [monthly, setMonthly] = useState(String(shown?.mensalidade_kz ?? ""));
  const [fee, setFee] = useState(String(shown?.taxa_ativacao_kz ?? current.taxa_ativacao ?? ""));
  const [chargeFee, setChargeFee] = useState(Number(shown?.taxa_ativacao_kz ?? 0) > 0);
  const [trial, setTrial] = useState(String(shown?.dias_teste ?? 0));
  const [contractStart, setContractStart] = useState(shown?.calendario_contrato?.inicio ?? "");
  const [contractMonths, setContractMonths] = useState(String(shown?.calendario_contrato?.meses ?? 12));
  const [firstDue, setFirstDue] = useState(shown?.calendario_contrato?.primeiro_vencimento ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const editBase=useRef<{updatedAt:string|null}|null>(null);
  const basePlan=typeof initialPlan==="string"&&Object.prototype.hasOwnProperty.call(commercialPlans,initialPlan)?initialPlan:"";
  const baseMonthly=String(shown?.mensalidade_kz??""),baseFee=String(shown?.taxa_ativacao_kz??current.taxa_ativacao??"");
  const baseCharge=Number(shown?.taxa_ativacao_kz??0)>0,baseTrial=String(shown?.dias_teste??0);
  const baseStart=shown?.calendario_contrato?.inicio??"",baseMonths=String(shown?.calendario_contrato?.meses??12),baseDue=shown?.calendario_contrato?.primeiro_vencimento??"";
  useEffect(()=>{
    if(editBase.current)return;
    setPlan(basePlan);setMonthly(baseMonthly);setFee(baseFee);setChargeFee(baseCharge);setTrial(baseTrial);
    setContractStart(baseStart);setContractMonths(baseMonths);setFirstDue(baseDue);
  },[updatedAt,basePlan,baseMonthly,baseFee,baseCharge,baseTrial,baseStart,baseMonths,baseDue]);

  async function save(terms: CommercialTerms | null) {
    if (busy || disabled) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/${id}/condicoes`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updated_at: editBase.current ? editBase.current.updatedAt : updatedAt, condicoes: terms }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.updated_at) {
        setError(result?.error || "Não foi possível guardar. Tenta novamente.");
        return;
      }
      editBase.current=null;
      onSaved(result);
      toast.success(terms ? "Condições visíveis para a escola." : "Condições ocultadas da escola.");
    } catch {
      setError("Falha de ligação. Tenta novamente.");
    } finally {
      setBusy(false);
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!monthly.trim() || !trial.trim() || (chargeFee && (!fee.trim() || Number(fee) <= 0))) {
      setError("Indica a mensalidade, os dias de teste e a taxa, se aplicável.");
      return;
    }
    const parsed = commercialTermsSchema.safeParse({
      plano: plan, mensalidade_kz: Number(monthly), taxa_ativacao_kz: chargeFee ? Number(fee) : 0, dias_teste: Number(trial),
      ...(contractStart || firstDue ? { calendario_contrato: { inicio: contractStart, meses: Number(contractMonths), primeiro_vencimento: firstDue } } : {}),
    });
    if (!parsed.success) return setError("Confere o plano e os valores.");
    void save(parsed.data);
  }

  return (
    <form className="space-y-3 rounded-xl border border-border bg-card p-4" onSubmit={publish} onChange={()=>{editBase.current??={updatedAt};}}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h4 className="text-sm font-semibold text-foreground">Condições comerciais</h4>
        <span className="text-xs text-muted-foreground">{shown ? "Visíveis para a escola" : "Ainda não visíveis"}</span>
      </div>
      <fieldset disabled={disabled || busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className={label}>Plano
          <select className={input} value={plan} onChange={e => setPlan(e.target.value)}>
            <option value="">Escolhe o plano</option>
            {Object.entries(commercialPlans).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <label className={label}>Mensalidade (Kz)
          <input className={input} type="number" min={0} max={100000000} step={1} placeholder="0 se não for cobrada" value={monthly} onChange={e => setMonthly(e.target.value)} />
        </label>
        <label className={label}>Dias de teste
          <input className={input} type="number" min={0} max={30} step={1} value={trial} onChange={e => setTrial(e.target.value)} />
        </label>
        <div className="space-y-2">
          <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-foreground">
            <input type="checkbox" checked={chargeFee} onChange={e => setChargeFee(e.target.checked)} /> Cobrar taxa de activação
          </label>
          {chargeFee && <label className={label}>Taxa de activação (Kz)
            <input className={input} type="number" min={1} max={100000000} step={1} value={fee} onChange={e => setFee(e.target.value)} />
          </label>}
        </div>
        <label className={label}>Início do contrato
          <input className={input} type="date" value={contractStart} onChange={e => { setContractStart(e.target.value); if (!firstDue && Number(trial)===0) setFirstDue(e.target.value); }} />
        </label>
        <label className={label}>Duração (meses)
          <input className={input} type="number" min={1} max={60} step={1} value={contractMonths} onChange={e => setContractMonths(e.target.value)} />
        </label>
        <label className={label}>Primeiro vencimento
          <input className={input} type="date" min={contractStart || undefined} value={firstDue} onChange={e => setFirstDue(e.target.value)} />
        </label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={disabled || busy} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {busy ? "A guardar…" : "Guardar e mostrar à escola"}
        </button>
        {shown && <button type="button" disabled={disabled || busy} onClick={() => void save(null)}
          className="min-h-11 rounded-xl border border-border px-4 text-sm text-foreground disabled:opacity-50">Ocultar da escola</button>}
      </div>
    </form>
  );
}

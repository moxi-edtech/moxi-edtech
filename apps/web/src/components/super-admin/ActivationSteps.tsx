"use client";

import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { manualStepActions, sortSteps, type ActivationStep, type ManualStepCode } from "@/lib/crm/activation-steps";

const statusLabel: Record<string, string> = { pendente: "Pendente", em_progresso: "Em curso", concluido: "Concluído" };
const button = "inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground disabled:opacity-50";

export default function ActivationSteps({ requestId, steps, editable, onChanged, onBusy }: {
  requestId: string; steps: readonly ActivationStep[]; editable: boolean; onChanged: () => void; onBusy?: (busy: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const { complete, reopen } = manualStepActions(steps);
  useEffect(() => { onBusy?.(saving); return () => onBusy?.(false); }, [onBusy, saving]);

  async function change(code: ManualStepCode, done: boolean) {
    if (lock.current) return;
    lock.current = true; setSaving(true); setError("");
    try {
      const response = await fetch(`/api/super-admin/onboarding/${encodeURIComponent(requestId)}/etapas`, {
        method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step_code: code, done }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) setError(payload?.error ?? "Não foi possível guardar a etapa.");
      else onChanged();
    } catch { setError("Não foi possível guardar a etapa. Tente novamente."); }
    finally { lock.current = false; setSaving(false); }
  }

  return <div className="space-y-2">
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <ul className="divide-y divide-border text-sm" aria-label="Etapas de activação">{sortSteps(steps).map(step => <li key={step.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-foreground">{step.title}</span>
      <span className="flex items-center gap-2 text-muted-foreground">{statusLabel[step.status] ?? step.status}
        {editable && step.step_code === complete && <button type="button" className={button} disabled={saving} aria-label={`Concluir: ${step.title}`} onClick={() => void change(complete, true)}><Check size={16} />{saving ? "A guardar…" : "Concluir"}</button>}
        {editable && step.step_code === reopen && <button type="button" className={button} disabled={saving} aria-label={`Reabrir: ${step.title}`} onClick={() => void change(reopen, false)}><RotateCcw size={16} />Reabrir</button>}
      </span>
    </li>)}</ul>
  </div>;
}

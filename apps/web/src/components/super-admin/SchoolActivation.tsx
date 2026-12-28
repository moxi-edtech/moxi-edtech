"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { activationBlocker } from "@/lib/crm/activation-steps";
import type { SchoolImplementation } from "@/lib/crm/school-implementation";
import ActivationSteps from "./ActivationSteps";
import ProvisionSchool from "./ProvisionSchool";
import { WorkspaceLink } from "./workspace-navigation";

const secondary = "inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-white disabled:opacity-50";

/** Da última etapa à escola criada, sem sair da ficha. */
export default function SchoolActivation({ value, disabled, onReload, onDismiss, onBusy, onEditing }: {
  value: SchoolImplementation; disabled: boolean; onReload: () => void; onDismiss: () => void;
  onBusy: (busy: boolean) => void; onEditing: (editing: boolean) => void;
}) {
  const [preparing, setPreparing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const open = ["pendente", "em_configuracao"].includes(value.status);
  const structureReviewed = !!value.estrutura_conferida_em;
  const structureRequired = value.estrutura_revisao_obrigatoria === true;
  const blocker = value.status === "activo" ? null : activationBlocker({ steps: value.steps, structureRequired, structureReviewed });
  const prepare = (next: boolean) => { setPreparing(next); onEditing(next); };

  async function confirmStructure() {
    if (confirming) return;
    setConfirming(true); onBusy(true); setError("");
    try {
      const response = await fetch(`/api/super-admin/onboarding/${encodeURIComponent(value.id)}/estrutura`, {
        method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updated_at: value.updated_at }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) setError(payload?.error ?? "Não foi possível confirmar a estrutura.");
      else onReload();
    } catch { setError("Não foi possível confirmar a estrutura. Tente novamente."); }
    finally { setConfirming(false); onBusy(false); }
  }

  if (preparing) return <ProvisionSchool request={value} embedded onBusy={onBusy} onClose={() => { prepare(false); onDismiss(); }} onDone={() => { prepare(false); onReload(); }} />;
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Activação da escola">
    <h3 className="font-semibold text-foreground">Etapas da activação</h3>
    <ActivationSteps requestId={value.id} steps={value.steps} editable={open && !disabled} onChanged={onReload} onBusy={onBusy} />
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {open && structureRequired && !structureReviewed && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">Confira a estrutura da escola, abaixo, antes de confirmar.</p>
      <button type="button" className={secondary} disabled={disabled || confirming} onClick={() => void confirmStructure()}>{confirming ? "A confirmar…" : "Confirmar estrutura"}</button>
    </div>}
    {value.status === "activo" ? <div className="flex flex-wrap items-center gap-2">
      <p className="w-full text-sm text-foreground">Escola criada. Falta a configuração académica, na área da escola.</p>
      {value.escola_id && <WorkspaceLink className={primary} href={`/super-admin/escolas/${encodeURIComponent(value.escola_id)}`}>Abrir escola</WorkspaceLink>}
      <button type="button" className={secondary} disabled={disabled} onClick={() => prepare(true)}>Retomar acesso do administrador</button>
    </div> : open && <div className="space-y-2">
      {blocker && <p className="text-sm text-muted-foreground"><strong className="text-foreground">Para preparar a escola:</strong> {blocker}</p>}
      <button type="button" className={primary} disabled={disabled || !!blocker} onClick={() => prepare(true)}><Database size={16} />Preparar escola</button>
    </div>}
  </section>;
}

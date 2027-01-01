"use client"

import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useState } from "react"
import { Button } from "@/components/ui/Button"
import { PLAN_NAMES, type PlanTier } from "@/config/plans"

type Props = {
  escolaId: string
  initialAlunoPortalEnabled: boolean
  initialPlano: PlanTier
}

export default function EscolaSettingsClient({ escolaId, initialAlunoPortalEnabled, initialPlano }: Props) {
  const [alunoPortalEnabled, setAlunoPortalEnabled] = useState(initialAlunoPortalEnabled)
  const [plano, setPlano] = useState<PlanTier>(initialPlano)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const workspace = useSuperAdminWorkspace()
  const [saved, setSaved] = useState({ plano: initialPlano, enabled: initialAlunoPortalEnabled })
  useWorkspaceGuard('school-settings', saving, plano !== saved.plano || alunoPortalEnabled !== saved.enabled)

  async function save(kind: "plan" | "portal") {
    if (saving || (kind === "plan" ? plano === saved.plano : alunoPortalEnabled === saved.enabled)) return;
    setSaving(true); setMsg("");
    try {
      const updates = kind === "plan" ? { plano } : { aluno_portal_enabled: alunoPortalEnabled };
      const res = await fetch(`/api/super-admin/escolas/${escolaId}/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates }) });
      const data = await res.json();
      if (!res.ok || data?.ok !== true) throw new Error(data?.error || "Não foi possível guardar.");
      setSaved(previous => kind === "plan" ? {...previous, plano} : {...previous, enabled: alunoPortalEnabled});
      setMsg("Configuração guardada."); workspace?.markChanged();
    } catch (e: unknown) { setMsg(e instanceof Error ? e.message : "Não foi possível guardar."); }
    finally { setSaving(false); }
  }
  return (
    <section className="rounded-xl border border-border bg-card p-4 text-foreground shadow-sm">
      <h2 className="text-lg font-semibold mb-3">Plano e Recursos</h2>
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="escola-plano" className="mb-1 block text-sm font-medium text-foreground">Plano</label>
          <select id="escola-plano" value={plano} disabled={saving} onChange={(e)=>setPlano(e.target.value as PlanTier)} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="essencial">{PLAN_NAMES.essencial}</option>
            <option value="profissional">{PLAN_NAMES.profissional}</option>
            <option value="premium">{PLAN_NAMES.premium}</option>
          </select>
          <Button className="mt-3" disabled={saving || plano === saved.plano} onClick={()=>void save("plan")} tone="gold">Guardar plano</Button>
        </div>
        <div className="space-y-3">
          <label className="flex items-center gap-3" htmlFor="aluno_portal"><input id="aluno_portal" type="checkbox" className="h-4 w-4 accent-klasse-gold" checked={alunoPortalEnabled} disabled={saving} onChange={(e)=>setAlunoPortalEnabled(e.target.checked)} /> Activar Portal do Aluno</label>
          <Button disabled={saving || alunoPortalEnabled === saved.enabled} onClick={()=>void save("portal")} tone="gold">Guardar acesso</Button>
        </div>
      </div>
      {msg && <p role="status" className="mt-3 text-sm text-muted-foreground">{msg}</p>}
    </section>
  )
}

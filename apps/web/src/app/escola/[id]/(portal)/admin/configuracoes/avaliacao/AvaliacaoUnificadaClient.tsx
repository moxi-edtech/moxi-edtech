"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { BookOpen, ChevronDown, Pencil, RefreshCw, Save } from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { EvaluationSettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { buildContextualPortalHref } from "@/lib/navigation";
import type { EffectiveGroup } from "@/lib/academico/effective-assessment-models";

type Preferences = {
  frequencia_modelo: "POR_AULA" | "POR_PERIODO";
  frequencia_min_percent: number;
  permitir_inscricao_condicional: boolean;
  permitir_progressao_com_recurso: boolean;
  has_config: boolean;
  policy_configured: boolean;
};
type Inventory = {
  anoLetivoId: string;
  anoLectivo: string;
  groups: EffectiveGroup[];
  turmasSemOfertas: { id: string; nome: string }[];
};
const types: Record<string, string> = { trimestral: 'Trimestral', estagio: 'Estágio', pap: 'PAP', isencao: 'Isenção', final_unica: 'Avaliação final' };
const states = {
  em_utilizacao: "Em utilização",
  regra_anterior: "Regra anterior",
  por_configurar: "Por configurar",
};
const card = "rounded-xl border border-border bg-card p-4 sm:p-5";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-bold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50";
const input = "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const displayNumber = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 4 });
function ModelGroup({ group }: { group: EffectiveGroup }) {
  const first = group.periods[0]?.componentes;
  const uniform = first && group.periods.every(p => JSON.stringify(p.componentes) === JSON.stringify(first));
  return (
    <details className="group rounded-xl border border-border bg-card">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{group.curso} · {group.classe}</p>
          {types[group.tipo] && <p className="text-xs text-muted-foreground">{types[group.tipo]}</p>}
          <p className="mt-1 text-sm text-muted-foreground">{uniform && first ? first.map(c => c.code + " " + c.peso + "%").join(" · ") : group.periods.length ? "Componentes por trimestre" : "Sem modelo fixado"}</p>
          <p className="mt-1 text-xs text-muted-foreground">{group.turmas.length} {group.turmas.length === 1 ? "turma" : "turmas"} · {group.ofertas} ofertas</p>
        </div>
        <span className={"rounded-full px-3 py-1 text-xs font-medium " + (group.estado === "em_utilizacao" ? "bg-klasse-green/10 text-klasse-green dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{states[group.estado]}</span>
        <span className="flex items-center gap-1 text-sm font-medium text-foreground">Ver modelo <ChevronDown className="h-4 w-4 group-open:rotate-180" /></span>
      </summary>
      <div className="space-y-4 border-t border-border p-4">
        {group.periods.length > 0 && <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground"><tr><th scope="col" className="py-2 pr-4">{group.tipo === "trimestral" ? "Trimestre" : "Período"}</th><th scope="col" className="py-2 pr-4">Componentes</th>{group.estado === "em_utilizacao" && group.tipo === "trimestral" && <th scope="col" className="py-2">Fórmula dos componentes</th>}</tr></thead>
            <tbody>{group.periods.map(p => <tr key={p.periodo} className="border-t border-border"><td className="py-3 pr-4">{p.periodo}.º</td><td className="py-3 pr-4">{p.componentes.map(c => c.code + " " + c.peso + "%").join(" · ")}</td>{group.estado === "em_utilizacao" && group.tipo === "trimestral" && <td className="py-3 font-mono text-xs">{p.componentes.map(c => c.code + " × " + displayNumber(c.peso / 100)).join(" + ")}</td>}</tr>)}</tbody>
          </table>
        </div>}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="font-semibold text-foreground">Avaliações existentes</dt><dd className="mt-1 text-muted-foreground">{group.instrumentos.length ? group.instrumentos.join(" · ") : "—"}</dd></div>
          <div><dt className="font-semibold text-foreground">Escala das avaliações</dt><dd className="mt-1 text-muted-foreground">{group.escalas.length ? group.escalas.map(n => "0–" + displayNumber(n)).join(" · ") : "—"}</dd></div>
          <div><dt className="font-semibold text-foreground">Turmas</dt><dd className="mt-1 text-muted-foreground">{group.turmas.map(t => t.nome).join(", ")}</dd></div>
          <div className="sm:col-span-2"><dt className="font-semibold text-foreground">Disciplinas</dt><dd className="mt-1 text-muted-foreground">{group.disciplinas.join(", ")}</dd></div>
        </dl>
      </div>
    </details>
  );
}

export default function AvaliacaoUnificadaClient({ escolaId, escolaParam = escolaId, contextual = false, startEditing = contextual, onSaved }: { escolaId: string; escolaParam?: string; contextual?: boolean; startEditing?: boolean; onSaved?: () => void }) {
  const pathname = usePathname();
  const yearId = useSearchParams()?.get("ano_letivo_id") ?? null;
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const url = "/api/escola/" + encodeURIComponent(escolaParam) + "/admin/configuracoes/avaliacao-frequencia";
  const { success, error } = useToast();
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [modelError, setModelError] = useState("");
  const [modelRetry, setModelRetry] = useState(0);
  const [saved, setSaved] = useState<Preferences | null>(null);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [prefError, setPrefError] = useState("");
  const [prefRetry, setPrefRetry] = useState(0);
  const [editing, setEditing] = useState(startEditing);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setInventory(null); setModelError("");
    const query = new URLSearchParams({ vista: "modelos" });
    if (yearId) query.set("ano_letivo_id", yearId);
    fetch(url + "?" + query, { cache: "no-store", signal: controller.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok || json?.ok !== true || !Array.isArray(json?.data?.groups)) throw new Error();
        if (!controller.signal.aborted) setInventory(json.data);
      }).catch(() => { if (!controller.signal.aborted) setModelError("Não foi possível carregar os modelos."); });
    return () => controller.abort();
  }, [url, yearId, modelRetry]);
  useEffect(() => {
    const controller = new AbortController();
    setSaved(null); setDraft(null); setPrefError("");
    fetch(url + "?vista=operacional", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok || json?.ok !== true || !json?.data) throw new Error();
        if (!controller.signal.aborted) { setSaved(json.data); setDraft(json.data); }
      }).catch(() => { if (!controller.signal.aborted) setPrefError("Não foi possível carregar a frequência e progressão."); });
    return () => controller.abort();
  }, [url, prefRetry]);
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setDraft(current => current ? { ...current, [key]: value } : current);
  }
  async function savePreferences() {
    if (!draft || saving || !Number.isInteger(draft.frequencia_min_percent) || draft.frequencia_min_percent < 0 || draft.frequencia_min_percent > 100) return;
    setSaving(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        scope: "operacional", frequencia_modelo: draft.frequencia_modelo, frequencia_min_percent: draft.frequencia_min_percent,
        permitir_inscricao_condicional: draft.permitir_inscricao_condicional, permitir_progressao_com_recurso: draft.permitir_progressao_com_recurso,
      }) });
      const json = await res.json();
      if (!res.ok || json?.ok !== true || json?.data?.ok !== true) throw new Error(json?.error ?? "Não foi possível guardar.");
      setSaved(json.data); setDraft(json.data); setEditing(false); success("Preferências guardadas."); onSaved?.();
    } catch (e) { error(e instanceof Error ? e.message : "Não foi possível guardar."); }
    finally { setSaving(false); }
  }
  const shown = editing ? draft : saved;
  return (
    <ConfigSystemShell escolaId={escolaId} title="Avaliação e frequência" subtitle="" menuItems={buildConfigMenuItems(base)} showInternalMenu={false} compact embedded backHref={base} prevHref={contextual ? undefined : base + "/calendario"} nextHref={contextual ? undefined : base + "/turmas"} saveDisabled>
      <div className="space-y-6">
        <section className={card} aria-labelledby="effective-models-title">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div><h2 id="effective-models-title" className="flex items-center gap-2 text-lg font-bold text-klasse-green"><BookOpen className="h-5 w-5" /> Modelos de avaliação</h2>{inventory && <p className="mt-1 text-sm text-muted-foreground">{inventory.anoLectivo}</p>}</div>
          </div>
          {modelError ? <div role="alert" className="space-y-2"><p className="text-sm">{modelError}</p><button type="button" className={secondary} onClick={() => setModelRetry(n => n + 1)}><RefreshCw className="h-4 w-4" /> Tentar novamente</button></div> : !inventory ? <EvaluationSettingsSkeleton /> : <div className="space-y-3">
            {!inventory.groups.length && <p className="text-sm text-muted-foreground">Nenhuma oferta curricular encontrada.</p>}
            {inventory.groups.map(group => <ModelGroup key={group.key} group={group} />)}
            {inventory.turmasSemOfertas.length > 0 && <p className="text-sm text-muted-foreground">Turmas sem ofertas: {inventory.turmasSemOfertas.map(t => t.nome).join(", ")}.</p>}
          </div>}
        </section>
        <section className={card} aria-labelledby="operational-settings-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="operational-settings-title" className="text-lg font-bold text-klasse-green">Frequência e progressão da escola</h2>
            {shown && !editing && <button type="button" onClick={() => setEditing(true)} className={secondary}><Pencil className="h-4 w-4" /> Editar</button>}
          </div>
          {prefError ? <div role="alert" className="space-y-2"><p className="text-sm">{prefError}</p><button type="button" className={secondary} onClick={() => setPrefRetry(n => n + 1)}><RefreshCw className="h-4 w-4" /> Tentar novamente</button></div> : !shown ? <EvaluationSettingsSkeleton /> :
          <div className="space-y-4">
            {!shown.has_config || !shown.policy_configured ? <p className="text-sm text-muted-foreground">Por configurar</p> : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm font-semibold"><span className="block">Registo de presença</span>{editing ? <select className={input} disabled={saving} value={shown.frequencia_modelo} onChange={e => change("frequencia_modelo", e.target.value as Preferences["frequencia_modelo"])}><option value="POR_AULA">Por aula</option><option value="POR_PERIODO">Por dia</option></select> : <span className="block font-normal text-muted-foreground">{shown.frequencia_modelo === "POR_AULA" ? "Por aula" : "Por dia"}</span>}</label>
              <label className="space-y-2 text-sm font-semibold"><span className="block">Frequência mínima (%)</span>{editing ? <input className={input} type="number" min={0} max={100} step={1} disabled={saving} value={Number.isNaN(shown.frequencia_min_percent) ? "" : shown.frequencia_min_percent} onChange={e => change("frequencia_min_percent", e.target.valueAsNumber)} /> : <span className="block font-normal text-muted-foreground">{shown.frequencia_min_percent}%</span>}</label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([["permitir_inscricao_condicional", "Permitir inscrição condicional"], ["permitir_progressao_com_recurso", "Permitir progressão com recurso"]] as const).map(([key,label]) => <label key={key} className="flex items-center gap-3 rounded-xl border border-border p-3 text-sm">{editing ? <input type="checkbox" className="h-4 w-4 accent-klasse-green" checked={shown[key]} disabled={saving} onChange={e => change(key,e.target.checked)} /> : <span className="font-medium text-muted-foreground">{shown[key] ? "Sim" : "Não"}</span>}{label}</label>)}
            </div>
            {editing && <div className="flex flex-wrap justify-end gap-2"><button type="button" className={secondary} disabled={saving} onClick={() => { setDraft(saved); setEditing(false); }}>Cancelar</button><button type="button" className={primary} disabled={saving || !Number.isInteger(shown.frequencia_min_percent) || shown.frequencia_min_percent < 0 || shown.frequencia_min_percent > 100} onClick={savePreferences}>{saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{saving ? "A guardar..." : "Guardar"}</button></div>}
          </div>}
        </section>
      </div>
    </ConfigSystemShell>
  );
}

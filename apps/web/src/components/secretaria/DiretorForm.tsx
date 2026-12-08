"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { getEscolaParamFromPath } from "@/lib/navigation";

interface DiretorFormProps { turmaId: string; onSuccess: () => void }
type Diretor = { professor_id: string; nome: string };
type Current = { ano_letivo_id: string; diretor_turma_id: string | null };

export default function DiretorForm({ turmaId, onSuccess }: DiretorFormProps) {
  const escola = getEscolaParamFromPath(usePathname());
  const [current, setCurrent] = useState<Current | null>(null);
  const [selected, setSelected] = useState("");
  const [diretores, setDiretores] = useState<Diretor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const query = escola ? "?" + new URLSearchParams({ escola_id: escola }) : "";
  const url = "/api/secretaria/turmas/" + turmaId + "/diretor" + query;

  useEffect(() => {
    const controller = new AbortController();
    setCurrent(null); setSelected(""); setDiretores([]); setError(null); setLoading(true);
    void (async () => {
      try {
        const options = { cache: "no-store" as const, signal: controller.signal };
        const [configRes, teachersRes] = await Promise.all([fetch(url, options), fetch("/api/secretaria/professores" + query, options)]);
        const [config, teachers] = await Promise.all([configRes.json(), teachersRes.json()]);
        if (!configRes.ok || !config.ok || !teachersRes.ok || !teachers.ok) throw new Error("Não foi possível carregar a atribuição.");
        if (controller.signal.aborted) return;
        setCurrent(config);
        setSelected(config.diretor_turma_id ?? "");
        setDiretores((teachers.items ?? []).filter((item: Diretor) => item.professor_id));
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível carregar a atribuição.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [url, query, retry]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!current || saving || loading) return;
    setSaving(true); setError(null);
    try {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ano_letivo_id: current.ano_letivo_id, diretor_turma_id: selected || null,
          expected_diretor_turma_id: current.diretor_turma_id }) });
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(result.error || "Não foi possível guardar.");
      onSuccess();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível guardar."); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} className="space-y-4">
    <label className="block text-sm font-medium" htmlFor="diretorTurma">Director de turma</label>
    <select id="diretorTurma" value={selected} disabled={loading || saving || !current} onChange={e => setSelected(e.target.value)}
      className="w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
      <option value="">Sem director</option>
      {selected && !diretores.some(d => d.professor_id === selected) && <option value={selected}>Director actual</option>}
      {diretores.map(d => <option key={d.professor_id} value={d.professor_id}>{d.nome}</option>)}
    </select>
    {loading && <p role="status" className="text-sm text-muted-foreground">A carregar…</p>}
    {error && <div role="alert" className="text-sm text-red-600">{error}<button type="button" onClick={() => setRetry(v => v + 1)} className="ml-2 underline">Actualizar</button></div>}
    <div className="flex justify-end gap-2">
      <button type="button" disabled={saving} onClick={onSuccess} className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm">Cancelar</button>
      <button type="submit" disabled={loading || saving || !current || selected === (current.diretor_turma_id ?? "")} className="min-h-11 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{saving ? "A guardar…" : "Guardar"}</button>
    </div>
  </form>;
}

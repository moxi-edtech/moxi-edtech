"use client";

import { useEffect, useId, useState } from "react";
import { usePathname } from "next/navigation";
import { getEscolaParamFromPath } from "@/lib/navigation";
import { failureKind, failureMessage } from "@/lib/academico/experience-presentation";

interface DiretorFormProps { turmaId: string; escolaId?: string; fixedProfessor?: Diretor; expectedDirector?: string | null; currentName?: string; onSuccess: () => void; onCancel?: () => void }
type Diretor = { professor_id: string; nome: string };
type Current = { ano_letivo_id: string; diretor_turma_id: string | null };

export default function DiretorForm({ turmaId, escolaId, fixedProfessor, expectedDirector, currentName, onSuccess, onCancel }: DiretorFormProps) {
  const fieldId = useId();
  const pathEscola = getEscolaParamFromPath(usePathname());
  const escola = escolaId ?? pathEscola;
  const [current, setCurrent] = useState<Current | null>(null);
  const [selected, setSelected] = useState("");
  const [diretores, setDiretores] = useState<Diretor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [selectedName, setSelectedName] = useState("");
  const query = escola ? "?" + new URLSearchParams({ escola_id: escola }) : "";
  const url = "/api/secretaria/turmas/" + turmaId + "/diretor" + query;

  useEffect(() => {
    const controller = new AbortController();
    setCurrent(null); setSelected(""); setSelectedName(""); setError(null); setLoading(true);
    void (async () => {
      try {
        const options = { cache: "no-store" as const, signal: controller.signal };
        const configRes = await fetch(url, options);
        const config = await configRes.json();
        if (!configRes.ok || !config.ok) throw new Error(failureMessage(configRes.status, "Não foi possível carregar a atribuição."));
        if (controller.signal.aborted) return;
        if (fixedProfessor && config.diretor_turma_id !== expectedDirector) throw new Error("A atribuição mudou. Feche e actualize a lista antes de continuar.");
        setCurrent(config);
        setSelected(fixedProfessor ? (expectedDirector === fixedProfessor.professor_id ? "" : fixedProfessor.professor_id) : config.diretor_turma_id ?? "");

      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível carregar a atribuição.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [url, retry, fixedProfessor?.professor_id, expectedDirector]);

  useEffect(() => {
    if (fixedProfessor) { setOptionsLoading(false); return; }
    const controller = new AbortController();
    setOptionsLoading(true); setDiretores([]); setMore(false);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ candidates: "1", q: search, offset: String(page * 30) });
      if (escola) params.set("escola_id", escola);
      void (async () => {
        try {
          const res = await fetch("/api/secretaria/turmas/" + turmaId + "/diretor?" + params, { cache: "no-store", signal: controller.signal });
          const data = await res.json();
          if (!res.ok || !data.ok || !Array.isArray(data.items)) throw new Error(failureMessage(res.status, "Não foi possível carregar os professores."));
          if (!controller.signal.aborted) { setDiretores(data.items); setMore(Boolean(data.has_more)); }
        } catch (cause) {
          if (!controller.signal.aborted) setError(cause instanceof Error && cause.message ? cause.message : "Não foi possível carregar os professores.");
        } finally {
          if (!controller.signal.aborted) setOptionsLoading(false);
        }
      })();
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [escola, turmaId, search, page, retry, fixedProfessor?.professor_id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!current || saving || loading || (!fixedProfessor && optionsLoading)) return;
    setSaving(true); setError(null);
    try {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ano_letivo_id: current.ano_letivo_id, diretor_turma_id: selected || null,
          expected_diretor_turma_id: current.diretor_turma_id }) });
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(failureKind(res.status) === "error" || failureKind(res.status) === "conflict" ? (result.error || failureMessage(res.status, "Não foi possível guardar.")) : failureMessage(res.status, "Não foi possível guardar."));
      onSuccess();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível guardar."); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} className="space-y-4">
    <label className="block text-sm font-medium" htmlFor={fixedProfessor ? undefined : fieldId}>Director de turma</label>
    {fixedProfessor ? <div className="space-y-2 text-sm"><p>{current?.diretor_turma_id === fixedProfessor.professor_id ? "Retirar a direcção desta turma de " : "Atribuir a direcção desta turma a "}<strong>{fixedProfessor.nome}</strong>?</p>{current?.diretor_turma_id && current.diretor_turma_id !== fixedProfessor.professor_id && <p className="text-muted-foreground">Esta operação substitui {currentName || "o director actual"} e revoga o acesso anterior.</p>}</div> : <>
    <input aria-label="Pesquisar professor" placeholder="Pesquisar professor" value={search} maxLength={100} disabled={saving}
      onChange={e => { setSearch(e.target.value); setPage(0); }} className="min-h-11 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" />
    <select id={fieldId} value={selected} disabled={loading || optionsLoading || saving || !current} onChange={e => { setSelected(e.target.value); setSelectedName(diretores.find(d => d.professor_id === e.target.value)?.nome ?? ""); }}
      className="min-h-11 w-full rounded-xl border border-border bg-card p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
      <option value="">Sem director</option>
      {selected && !diretores.some(d => d.professor_id === selected) && <option value={selected}>{selectedName || "Director actual"}</option>}
      {diretores.map(d => <option key={d.professor_id} value={d.professor_id}>{d.nome}</option>)}
    </select>
    {!optionsLoading && diretores.length === 0 && <p className="text-sm text-muted-foreground">{search.trim() ? "Nenhum professor encontrado para esta pesquisa." : "Nenhum professor candidato disponível para esta turma."}</p>}
    <div className="flex items-center justify-between gap-2 text-sm"><button type="button" disabled={page === 0 || optionsLoading || saving} onClick={() => setPage(p => p - 1)} className="min-h-11 min-w-11 rounded-xl border border-border px-3 disabled:opacity-50">Anterior</button><span>Página {page + 1}</span><button type="button" disabled={!more || optionsLoading || saving} onClick={() => setPage(p => p + 1)} className="min-h-11 min-w-11 rounded-xl border border-border px-3 disabled:opacity-50">Seguinte</button></div>
    </>}
    {!fixedProfessor && current?.diretor_turma_id && selected !== (current.diretor_turma_id ?? "") && <p className="text-sm text-muted-foreground">Ao guardar, o director anterior perde o acesso de direcção a esta turma.</p>}
    {(loading || optionsLoading) && <p role="status" className="text-sm text-muted-foreground">A carregar…</p>}
    {error && <div role="alert" className="text-sm text-red-600"><p>{error}</p><button type="button" onClick={() => setRetry(v => v + 1)} className="min-h-11 px-2 font-semibold underline">Actualizar</button></div>}
    <div className="flex justify-end gap-2">
      <button type="button" disabled={saving} onClick={onCancel ?? onSuccess} className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm">Cancelar</button>
      <button type="submit" disabled={loading || optionsLoading || saving || !current || selected === (current.diretor_turma_id ?? "")} className="min-h-11 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{saving ? "A guardar…" : "Guardar"}</button>
    </div>
  </form>;
}

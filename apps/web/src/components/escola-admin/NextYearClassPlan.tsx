"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CLASS_PLAN_SHIFTS, classPlanKey, type ClassPlanClass, type ClassPlanRow } from "@/lib/academic-year/class-plan";

type Plan = {
  ano: number;
  rev: number;
  applied_rev?: number | null;
  turmas: ClassPlanRow[];
  opcoes: ClassPlanClass[];
  modelos: ClassPlanRow[];
  maisModelos: boolean;
};
type Entry = { key: string; row: ClassPlanRow };
const inputStyle = "min-h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground";
const makeEntry = (row: ClassPlanRow): Entry => ({ key: crypto.randomUUID(), row });

export default function NextYearClassPlan({ escolaParam }: { escolaParam: string }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const endpoint = `/api/escolas/${encodeURIComponent(escolaParam)}/turmas/preparacao`;

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(endpoint, { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Não foi possível carregar as turmas.");
      if (signal?.aborted) return;
      setPlan(json);
      setEntries(json.turmas.map(makeEntry));
      setDirty(false);
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "Não foi possível carregar as turmas.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function change(next: Entry[]) {
    setEntries(next);
    setDirty(true);
    setError("");
    setNotice("");
  }

  function update(key: string, patch: Partial<ClassPlanRow>) {
    change(entries.map((entry) => entry.key === key ? { ...entry, row: { ...entry.row, ...patch } } : entry));
  }

  function copyCurrent() {
    if (!plan) return;
    const seen = new Set(entries.map(({ row }) => classPlanKey(row)));
    const copies = plan.modelos.filter((row) => {
      const key = classPlanKey(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (entries.length + copies.length > 300 || plan.maisModelos) {
      setError("Não é possível copiar mais de 300 turmas de uma vez.");
    } else if (copies.length > 0) {
      change([...entries, ...copies.map(makeEntry)]);
      setNotice(copies.length === 1 ? "1 turma adicionada ao rascunho." : `${copies.length} turmas adicionadas ao rascunho.`);
    } else {
      setNotice("Estas turmas já estão no rascunho.");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan || saving || plan.applied_rev) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ano: plan.ano, rev: plan.rev, turmas: entries.map(({ row }) => row) }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Não foi possível guardar o rascunho.");
      setPlan({ ...plan, rev: json.rev });
      setEntries(entries.map((entry, index) => ({ ...entry, row: json.turmas[index] })));
      setDirty(false);
      setNotice("Rascunho guardado.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível guardar o rascunho.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-foreground">Preparar turmas</h1>
        {plan && <p className="mt-1 text-sm text-muted-foreground">{plan.ano}/{plan.ano + 1} · {plan.applied_rev ? "Aplicado" : "Rascunho"}</p>}
      </header>
      {loading && <p role="status" className="text-sm text-muted-foreground">A carregar…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!loading && !plan && error && <Button type="button" onClick={() => void load()}>Tentar novamente</Button>}
      {!loading && plan && (
        <form onSubmit={save} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {plan.modelos.length > 0 && (
              <Button type="button" variant="outline" disabled={saving || Boolean(plan.applied_rev)} onClick={copyCurrent}>
                <Copy size={16} aria-hidden /> Copiar do ano actual
              </Button>
            )}
            <Button type="button" variant="outline" disabled={saving || Boolean(plan.applied_rev) || !plan.opcoes.length || entries.length >= 300}
              onClick={() => change([...entries, makeEntry({ classe_id: "", nome: "", turno: "Manhã", sala: "", vagas: 0 })])}>
              <Plus size={16} aria-hidden /> Adicionar turma
            </Button>
          </div>
          {entries.length === 0 && (
            <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
              {plan.opcoes.length ? "Ainda não há turmas no rascunho." : "Adicione os cursos e as classes da escola primeiro."}
            </p>
          )}
          {entries.map(({ key, row }, index) => (
            <fieldset key={key} disabled={saving || Boolean(plan.applied_rev)} className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card p-3 lg:grid-cols-[2fr_1fr_1fr_1fr_0.7fr_auto]">
              <legend className="sr-only">Turma {index + 1}</legend>
              <label className="col-span-2 text-sm lg:col-span-1">Curso e classe
                <select className={inputStyle} required value={row.classe_id} onChange={(e) => update(key, { classe_id: e.target.value })}>
                  <option value="">Seleccionar</option>
                  {plan.opcoes.map((item) => <option key={item.id} value={item.id}>{item.curso} · {item.nome}</option>)}
                  {row.classe_id && !plan.opcoes.some(({ id }) => id === row.classe_id) && <option value={row.classe_id} disabled>Classe indisponível</option>}
                </select>
              </label>
              <label className="text-sm">Turma
                <input className={inputStyle} required maxLength={100} value={row.nome} onChange={(e) => update(key, { nome: e.target.value })} />
              </label>
              <label className="text-sm">Turno
                <select className={inputStyle} value={row.turno} onChange={(e) => update(key, { turno: e.target.value as ClassPlanRow["turno"] })}>
                  {CLASS_PLAN_SHIFTS.map((shift) => <option key={shift}>{shift}</option>)}
                </select>
              </label>
              <label className="text-sm">Sala
                <input className={inputStyle} maxLength={50} value={row.sala} onChange={(e) => update(key, { sala: e.target.value })} />
              </label>
              <label className="text-sm">Vagas
                <input className={inputStyle} required type="number" min={1} max={999} value={row.vagas || ""} onChange={(e) => update(key, { vagas: Number(e.target.value) })} />
              </label>
              <button type="button" aria-label={`Remover turma ${index + 1}`} onClick={() => change(entries.filter((entry) => entry.key !== key))}
                className="min-h-10 justify-self-start self-end rounded-lg px-3 text-muted-foreground hover:bg-muted hover:text-foreground">
                <Trash2 size={16} aria-hidden />
              </button>
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!dirty || saving || Boolean(plan.applied_rev)}>{saving ? "A guardar…" : "Guardar rascunho"}</Button>
            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          </div>
        </form>
      )}
    </section>
  );
}

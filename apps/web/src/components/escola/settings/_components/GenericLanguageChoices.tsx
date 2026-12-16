"use client";

import { useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { completeLanguageChoices } from "@/lib/academico/curricular-language-choice";

type Row = { id: string; nome: string | null; turno: string | null };
type Props = {
  turmas: readonly Row[];
  dual: boolean;
  disabled: boolean;
  onSave: (choices: Record<string, "en" | "fr">) => Promise<void>;
};

export default function GenericLanguageChoices({ turmas, dual, disabled, onSave }: Props) {
  const [choices, setChoices] = useState<Record<string, "en" | "fr">>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const valid = completeLanguageChoices(turmas.map(t => t.id), choices, dual);
  const save = async () => {
    if (!valid || disabled || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try { await onSave(choices); }
    catch (err) { setError(err instanceof Error ? err.message : "Não foi possível guardar as escolhas."); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <section className="rounded-xl border border-border bg-card p-4 space-y-3">
    <h3 className="text-sm font-semibold text-klasse-green">Definir línguas estrangeiras</h3>
    {turmas.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma turma para definir a língua estrangeira neste passo.</p> :
    <p className="text-xs text-muted-foreground">A escolha actual de cada turma não é mostrada aqui. Seleccione a língua de cada turma antes de guardar; guardar aplica a escolha a estas turmas.</p>}
    {turmas.map(row => <fieldset key={row.id} disabled={busy || disabled} className="rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">{row.nome ?? "Turma"}{row.turno ? " · " + row.turno : ""}</legend>
      {dual ? <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-klasse-gold" checked={choices[row.id] === "en"} onChange={e => setChoices(prev => {
          const next = { ...prev }; if (e.target.checked) next[row.id] = "en"; else delete next[row.id]; return next;
        })}/>
        Língua Estrangeira I — Inglês · II — Francês
      </label> : <div className="flex flex-wrap gap-4">
        {([{ value: "en", label: "Inglês" }, { value: "fr", label: "Francês" }] as const).map(option => <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="radio" name={"language-" + row.id} className="h-5 w-5 shrink-0 accent-klasse-gold" checked={choices[row.id] === option.value}
            onChange={() => setChoices(prev => ({ ...prev, [row.id]: option.value }))}/>
          {option.label}
        </label>)}
      </div>}
    </fieldset>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {turmas.length > 0 && !valid && !busy && <p role="status" className="text-xs text-muted-foreground">Falta seleccionar a língua de todas as turmas para poder guardar.</p>}
    <div className="flex justify-end"><Button type="button" tone="gold" loading={busy} disabled={!valid || busy || disabled} className="min-h-11"
      onClick={() => void save()}><Check size={16}/>{busy ? "A guardar…" : "Guardar escolhas"}</Button></div>
  </section>;
}

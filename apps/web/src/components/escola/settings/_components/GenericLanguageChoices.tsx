"use client";

import { useRef, useState } from "react";
import { Check } from "lucide-react";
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
    {turmas.map(row => <fieldset key={row.id} disabled={busy || disabled} className="rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">{row.nome ?? "Turma"}{row.turno ? " · " + row.turno : ""}</legend>
      {dual ? <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-klasse-gold" checked={choices[row.id] === "en"} onChange={e => setChoices(prev => {
          const next = { ...prev }; if (e.target.checked) next[row.id] = "en"; else delete next[row.id]; return next;
        })}/>
        Língua Estrangeira I — Inglês · II — Francês
      </label> : <div className="flex flex-wrap gap-4">
        {([{ value: "en", label: "Inglês" }, { value: "fr", label: "Francês" }] as const).map(option => <label key={option.value} className="flex items-center gap-2 text-sm">
          <input type="radio" name={"language-" + row.id} className="accent-klasse-gold" checked={choices[row.id] === option.value}
            onChange={() => setChoices(prev => ({ ...prev, [row.id]: option.value }))}/>
          {option.label}
        </label>)}
      </div>}
    </fieldset>)}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="flex justify-end"><button type="button" disabled={!valid || busy || disabled}
      className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50"
      onClick={() => void save()}><Check size={16}/>{busy ? "A guardar…" : "Guardar escolhas"}</button></div>
  </section>;
}

"use client";
import { luandaLocalToIso, REOPENING_MAX_DAYS, REOPENING_PRESET_HOURS } from "@/lib/academico/reopening-validity";
export type ValidityChoice = { mode: "preset" | "ate"; horas: number; ateLocal: string };
export const defaultValidity: ValidityChoice = { mode: "preset", horas: 24, ateLocal: "" };
export function validityPayload(v: ValidityChoice) {
  return v.mode === "preset"
    ? { validade: { tipo: "preset", horas: v.horas } }
    : { validade: { tipo: "ate", expiraEm: luandaLocalToIso(v.ateLocal) } };
}
export function validityExpiryIso(v: ValidityChoice): string | null {
  return v.mode === "ate" ? luandaLocalToIso(v.ateLocal) : new Date(Date.now() + v.horas * 3600_000).toISOString();
}
export default function ReopeningValidityPicker({ value, onChange, disabled }: { value: ValidityChoice; onChange: (v: ValidityChoice) => void; disabled?: boolean }) {
  const btn = "min-h-11 rounded-xl border px-3 py-2 text-sm font-medium disabled:opacity-50";
  return <fieldset className="space-y-2" disabled={disabled}>
    <legend className="text-sm font-medium">Validade da autorização</legend>
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Validade da autorização">
      {REOPENING_PRESET_HOURS.map(h => <button key={h} type="button" role="radio" aria-checked={value.mode === "preset" && value.horas === h}
        onClick={() => onChange({ ...value, mode: "preset", horas: h })}
        className={btn + (value.mode === "preset" && value.horas === h ? " border-klasse-gold bg-muted" : " border-border")}>{h === 1 ? "1 hora" : h + " horas"}</button>)}
      <button type="button" role="radio" aria-checked={value.mode === "ate"} onClick={() => onChange({ ...value, mode: "ate" })}
        className={btn + (value.mode === "ate" ? " border-klasse-gold bg-muted" : " border-border")}>Até data/hora</button>
    </div>
    {value.mode === "ate" && <label className="block text-sm">Válido até (hora de Luanda, máximo {REOPENING_MAX_DAYS} dias)
      <input type="datetime-local" value={value.ateLocal} onChange={e => onChange({ ...value, ateLocal: e.target.value })}
        className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" /></label>}
  </fieldset>;
}

"use client";
import { intakeContextKeys, intakeContextLabels, type IntakeContextForm, type IntakeContextKey } from "@/lib/student-records/intake-context";

export function IntakeContextFields({ value, onChange, disabled = false }: {
  value: IntakeContextForm;
  onChange?: (key: IntakeContextKey, value: string) => void;
  disabled?: boolean;
}) {
  if (!onChange) return (
    <dl className="grid gap-3 md:grid-cols-2">
      {intakeContextKeys.map(key => (
        <div key={key} className="rounded-xl border border-border p-3">
          <dt className="text-xs text-muted-foreground">{intakeContextLabels[key]}</dt>
          <dd className="mt-1 break-words text-sm font-medium text-foreground">{value[key] || "Não informado"}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <details className="rounded-xl border border-border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold text-foreground">Percurso de ingresso (opcional)</summary>
      <p className="mt-2 text-xs text-muted-foreground">Informações declaradas para revisão pela escola. Não alteram a matrícula, disciplinas ou documentos oficiais.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {intakeContextKeys.map(key => (
          <label key={key} className="space-y-1.5">
            <span className="block text-xs font-semibold text-foreground">{intakeContextLabels[key]}</span>
            <input value={value[key]} disabled={disabled} maxLength={160}
              onChange={event => onChange(key, event.target.value)}
              className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-60" />
          </label>
        ))}
      </div>
    </details>
  );
}

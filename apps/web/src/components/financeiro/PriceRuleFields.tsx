"use client";

import type { PriceRuleField, PriceRuleValues } from "@/lib/financeiro/price-rule-form";

const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const labels: Record<PriceRuleField, string> = {
  propina: "Propina mensal (Kz)", matricula: "Matrícula (Kz)",
  confirmacao: "Rematrícula (Kz)", dia: "Dia de vencimento", multa: "Multa por atraso (%)",
};

/** Controlled fields only. No data reads, effects or persistence. */
export function PriceRuleFields({ values, fields, onChange, disabled }: {
  values: PriceRuleValues;
  fields: readonly PriceRuleField[];
  onChange: (field: PriceRuleField, value: string) => void;
  disabled?: boolean;
}) {
  return <div className="space-y-3">{fields.map(key => <label key={key} className="block space-y-1 text-sm font-medium">
    {labels[key]}
    {key === "dia"
      ? <select className={field} value={values[key]} disabled={disabled} onChange={e=>onChange(key,e.target.value)}>
          <option value="">Seleccionar</option>{Array.from({length:31},(_,i)=><option key={i+1} value={i+1}>Dia {i+1}</option>)}
        </select>
      : <input className={field} inputMode="decimal" value={values[key]} disabled={disabled}
          onChange={e=>onChange(key,e.target.value)} placeholder={key==="confirmacao"?"Em branco: manter / valor padrão":undefined}/>}
  </label>)}</div>;
}
